"use server";

// Move-In inspection server actions — Prompt 2 scope.
//
// Inspections, participants and per-room progress. NOTHING about capture,
// geolocation, media, AI, findings or reports exists yet, and no action here
// implies any of it: "Start room" claims a room for coordination, it does not
// capture anything.
//
// SECURITY SHAPE (repo convention): every write runs on the service role, which
// bypasses RLS, and is therefore preceded by an explicit in-code authority
// check. Client-supplied ids are untrusted LOOKUPS, never assertions — every one
// of them is re-resolved server-side and checked against the caller's occupancy.
//
// THE TEMPORAL RULE, restated because every action depends on it: property
// identity is never sufficient. Access is a function of an occupancy PERIOD
// overlapping the inspection WINDOW.

import { supabaseServer } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import {
  acceptsRoomWork,
  canTransition,
  claimExpiryFrom,
  evaluateClaim,
  timestampsForTransition,
  type InspectionRoomStatus,
  type InspectionStatus,
} from "@/lib/property/inspection";
// `CreateInspectionData` is IMPORTED as a type and not re-exported from here.
// Every export of a "use server" file becomes a callable action reference, so a
// re-exported type compiles to a runtime identifier that does not exist — a 500
// on any page importing it. Consumers take it from the service module directly.
import {
  createInspectionForUser,
  type CreateInspectionData,
} from "@/lib/property/inspection-service";
import {
  canManageInspection,
  canParticipateInInspection,
  canUpdateInspectionRoom,
  isOccupancyAssignedToPrivateRoomAtInspection,
  type OccupancyRef,
} from "@/lib/property/inspection-access";
import { evaluateCompleteness } from "@/lib/property/inspection-progress";
import type { OccupancyStatus } from "@/lib/property/occupancy";
// The inspection READ MODEL and the temporal choke point moved to a `server-only`
// module so the native `/v1` route can share them — a "use server" file's exports
// are callable actions, not importable helpers. This file keeps only the COOKIE
// identity wrapper (`getInspectionView`); the projection lives once, there.
import {
  getInspectionViewForUser,
  loadRoomAssignments,
  resolveInspectionContext,
} from "@/lib/property/inspection-view";
import type { InspectionViewOutcome } from "@/lib/property/inspection-view-types";

export type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? { data?: undefined } : { data: T }))
  | { ok: false; message: string; code?: string };

function fail(message: string, code?: string): ActionResult<never> {
  return { ok: false, message, code };
}

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

// ── Creation ───────────────────────────────────────────────────────────────

/**
 * Create the property's Move-In inspection.
 *
 * The browser supplies ONE thing: which property. Everything else — the
 * occupancy, the window, the type, the status, the LEAD participant, the room
 * snapshot — is server-determined. There is deliberately no way for a caller to
 * choose a window, a type outside MOVE_IN, or another person's occupancy.
 *
 * ── WHY THE BODY LIVES IN lib/property/inspection-service.ts ───────────────
 * The native /v1 API needs exactly these rules and must NOT resolve its caller
 * from a cookie. Everything except that first line is therefore identity-source
 * agnostic and lives in the service module; this function is now the cookie
 * half and nothing else. One implementation, two callers — so a future change
 * to the cohort gate, the jurisdiction check or the empty-inspection
 * precondition cannot land on the web and miss the phone.
 *
 * The result shape, its messages and its codes are unchanged: the outcome
 * carries the code this action has always published, including for the
 * refusals that deliberately publish none.
 */
export async function createPropertyInspection(
  propertyId: string,
): Promise<ActionResult<CreateInspectionData>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const outcome = await createInspectionForUser(propertyId, userId);
  if (!outcome.ok) return fail(outcome.message, outcome.code);
  return { ok: true, data: outcome.data };
}

// ── Participants ───────────────────────────────────────────────────────────

/**
 * Add a housemate to the inspection.
 *
 * Property occupancy IS the identity — there is deliberately no second
 * share-token system for inspections. Being an occupant does not make you a
 * participant automatically; someone with authority adds you, and the temporal
 * rule still applies.
 */
export async function addInspectionParticipant(
  inspectionId: string,
  occupancyId: string,
): Promise<ActionResult<{ participantId: string }>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const ctx = await resolveInspectionContext(String(inspectionId ?? ""), userId);
  if (!ctx) return fail("We couldn't find that move-in.");
  if (!canManageInspection(ctx.participant)) {
    return fail("You don't have permission to add people to this move-in.");
  }

  const db = supabaseAdmin();
  const { data: target } = await db
    .from("property_occupancies")
    .select("*")
    .eq("id", String(occupancyId ?? ""))
    .maybeSingle();
  if (!target) return fail("We couldn't find that person.");

  const targetRef: OccupancyRef = {
    id: target.id,
    propertyId: target.property_id,
    status: target.status as OccupancyStatus,
    startsOn: target.starts_on,
    endsOn: target.ends_on,
  };

  // Same property + readable occupancy + TEMPORAL OVERLAP + inspection open.
  const eligible = canParticipateInInspection(targetRef, ctx.ref);
  if (!eligible.ok) return fail(eligible.reason, eligible.code);

  const { data: created, error } = await db
    .from("inspection_participants")
    .insert({
      inspection_id: ctx.inspection.id,
      property_id: ctx.inspection.property_id,
      property_occupancy_id: target.id,
      role: "CONTRIBUTOR",
      status: "ACTIVE",
    })
    .select("id")
    .single();

  if (error || !created) {
    if (error?.code === "23505") {
      return fail("They're already part of this move-in.", "ALREADY_PARTICIPANT");
    }
    console.error("[inspection] add participant failed:", error?.message);
    return fail("We couldn't add them. Please try again.");
  }

  return { ok: true, data: { participantId: created.id } };
}

/**
 * Remove someone from the inspection.
 *
 * Never a DELETE. Provenance is preserved by moving to REVOKED, so that once
 * evidence exists it stays attributable to whoever contributed it — and so this
 * milestone does not build something a later one has to undo.
 */
export async function revokeInspectionParticipant(
  inspectionId: string,
  participantId: string,
): Promise<ActionResult> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const ctx = await resolveInspectionContext(String(inspectionId ?? ""), userId);
  if (!ctx) return fail("We couldn't find that move-in.");
  if (!canManageInspection(ctx.participant)) {
    return fail("You don't have permission to change this move-in.");
  }
  if (ctx.participant?.id === participantId) {
    return fail("You can't remove yourself as the lead.");
  }

  const db = supabaseAdmin();
  const { error } = await db
    .from("inspection_participants")
    .update({ status: "REVOKED" })
    .eq("id", String(participantId ?? ""))
    .eq("inspection_id", ctx.inspection.id);

  if (error) {
    console.error("[inspection] revoke participant failed:", error.message);
    return fail("We couldn't remove them. Please try again.");
  }
  return { ok: true };
}

// ── Room claiming ──────────────────────────────────────────────────────────

/**
 * Claim a room to work on it.
 *
 * A claim is COORDINATION, not a lock and not an evidence right: it stops two
 * housemates scanning the kitchen at once. It expires, so a crashed browser
 * cannot leave a room reading "Sarah is scanning" forever. Nothing downstream
 * may derive media access from a claim.
 *
 * PRIVATE rooms additionally require the caller to be the assigned occupant FOR
 * A PERIOD OVERLAPPING THIS INSPECTION — not "currently assigned", which would
 * let a later reassignment reach back into a running inspection.
 */
export async function claimInspectionRoom(
  inspectionId: string,
  inspectionRoomId: string,
): Promise<ActionResult<{ claimExpiresAt: string }>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const ctx = await resolveInspectionContext(String(inspectionId ?? ""), userId);
  if (!ctx) return fail("We couldn't find that move-in.");
  if (!ctx.participant || ctx.participant.status !== "ACTIVE") {
    return fail("You're not an active participant in this move-in.");
  }
  if (!acceptsRoomWork(ctx.ref.status)) {
    return fail("This move-in isn't in progress.", "INSPECTION_NOT_IN_PROGRESS");
  }

  const db = supabaseAdmin();
  const { data: room } = await db
    .from("inspection_rooms")
    .select("*")
    .eq("id", String(inspectionRoomId ?? ""))
    .eq("inspection_id", ctx.inspection.id)
    .maybeSingle();
  if (!room) return fail("We couldn't find that room.");

  // Private-room authority, evaluated against the inspection window.
  let isAssigned = true;
  if (room.room_scope === "PRIVATE") {
    const assignments = await loadRoomAssignments(ctx.inspection.property_id);
    isAssigned = isOccupancyAssignedToPrivateRoomAtInspection(
      ctx.occupancy.id,
      room.property_room_id,
      assignments,
      ctx.ref,
    );
  }

  const now = new Date();
  const decision = evaluateClaim(
    {
      assignedParticipantId: room.assigned_participant_id,
      claimExpiresAt: room.claim_expires_at,
    },
    ctx.participant.id,
    now,
    {
      roomStatus: room.status as InspectionRoomStatus,
      isPrivate: room.room_scope === "PRIVATE",
      isAssignedOccupantIfPrivate: isAssigned,
    },
  );
  if (!decision.ok) return fail(decision.reason, decision.code);

  const expires = claimExpiryFrom(now);

  // Compare-and-set on the claim we read. If someone else took it in between,
  // zero rows update and we refuse rather than silently stealing it.
  let update = db
    .from("inspection_rooms")
    .update({
      assigned_participant_id: ctx.participant.id,
      claimed_at: now.toISOString(),
      claim_expires_at: expires.toISOString(),
      status: room.status === "NOT_STARTED" ? "IN_PROGRESS" : room.status,
      started_at: room.started_at ?? now.toISOString(),
    })
    .eq("id", room.id);

  update =
    room.assigned_participant_id === null
      ? update.is("assigned_participant_id", null)
      : update.eq("assigned_participant_id", room.assigned_participant_id);

  const { data: updated, error } = await update.select("id");

  if (error) {
    console.error("[inspection] claim failed:", error.message);
    return fail("We couldn't start that room. Please try again.");
  }
  if (!updated || updated.length === 0) {
    return fail("Someone else just started that room.", "CLAIM_RACE_LOST");
  }

  return { ok: true, data: { claimExpiresAt: expires.toISOString() } };
}

/** Extend your own live claim. The heartbeat that keeps a room from expiring. */
export async function heartbeatInspectionRoom(
  inspectionId: string,
  inspectionRoomId: string,
): Promise<ActionResult<{ claimExpiresAt: string }>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const ctx = await resolveInspectionContext(String(inspectionId ?? ""), userId);
  if (!ctx?.participant) return fail("We couldn't find that move-in.");

  const expires = claimExpiryFrom(new Date());
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("inspection_rooms")
    .update({ claim_expires_at: expires.toISOString() })
    .eq("id", String(inspectionRoomId ?? ""))
    .eq("inspection_id", ctx.inspection.id)
    // Only the holder may extend.
    .eq("assigned_participant_id", ctx.participant.id)
    .select("id");

  if (error || !data || data.length === 0) {
    return fail("You don't hold that room.", "NOT_CLAIM_HOLDER");
  }
  return { ok: true, data: { claimExpiresAt: expires.toISOString() } };
}

/** Explicitly give a room back. */
export async function releaseInspectionRoom(
  inspectionId: string,
  inspectionRoomId: string,
): Promise<ActionResult> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const ctx = await resolveInspectionContext(String(inspectionId ?? ""), userId);
  if (!ctx?.participant) return fail("We couldn't find that move-in.");

  const db = supabaseAdmin();
  const { error } = await db
    .from("inspection_rooms")
    .update({
      assigned_participant_id: null,
      claimed_at: null,
      claim_expires_at: null,
    })
    .eq("id", String(inspectionRoomId ?? ""))
    .eq("inspection_id", ctx.inspection.id)
    .eq("assigned_participant_id", ctx.participant.id);

  if (error) {
    console.error("[inspection] release failed:", error.message);
    return fail("We couldn't release that room.");
  }
  return { ok: true };
}

// ── Room status ────────────────────────────────────────────────────────────

/**
 * Mark a room's workflow state.
 *
 * NOTE the honesty constraint: marking a room COMPLETE here means the room's
 * WORKFLOW is done, not that evidence exists — there is no capture yet. The
 * completeness service keeps those two ideas separate deliberately.
 */
export async function setInspectionRoomStatus(
  inspectionId: string,
  inspectionRoomId: string,
  status: InspectionRoomStatus,
  skipReason?: string,
): Promise<ActionResult> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const ctx = await resolveInspectionContext(String(inspectionId ?? ""), userId);
  if (!ctx?.participant || ctx.participant.status !== "ACTIVE") {
    return fail("You're not an active participant in this move-in.");
  }
  if (!acceptsRoomWork(ctx.ref.status)) {
    return fail("This move-in isn't in progress.");
  }

  const db = supabaseAdmin();
  const { data: room } = await db
    .from("inspection_rooms")
    .select("*")
    .eq("id", String(inspectionRoomId ?? ""))
    .eq("inspection_id", ctx.inspection.id)
    .maybeSingle();
  if (!room) return fail("We couldn't find that room.");

  // Only the claim holder changes a claimed room, so two people can't fight
  // over one room's state.
  if (
    room.assigned_participant_id !== null &&
    room.assigned_participant_id !== ctx.participant.id
  ) {
    return fail("Someone else is working on that room.", "HELD_BY_OTHER");
  }

  // PRIVATE-ROOM AUTHORITY. The holder check above is NOT sufficient on its own:
  // an UNCLAIMED private room has assigned_participant_id null, so without this
  // any active participant could mark a housemate's bedroom COMPLETE — or worse,
  // SKIPPED with a reason attributed to a room they were never entitled to touch.
  // The database trigger cannot catch it either: inspection_room_claim_guard()
  // returns early when no assignee is being set, and the service role carries no
  // actor identity the database could check. So this is the enforcement point.
  const updatable = canUpdateInspectionRoom({
    roomScope: room.room_scope as "SHARED" | "PRIVATE",
    propertyRoomId: room.property_room_id,
    participant: ctx.participant,
    occupancyId: ctx.occupancy.id,
    assignments:
      room.room_scope === "PRIVATE"
        ? await loadRoomAssignments(ctx.inspection.property_id)
        : [],
    inspection: ctx.ref,
  });
  if (!updatable.ok) return fail(updatable.reason, updatable.code);

  const now = new Date().toISOString();
  const patch: Database["public"]["Tables"]["inspection_rooms"]["Update"] = {
    status,
  };

  if (status === "COMPLETE") {
    patch.completed_at = now;
    // Finishing releases the claim.
    patch.assigned_participant_id = null;
    patch.claimed_at = null;
    patch.claim_expires_at = null;
  } else if (status === "SKIPPED") {
    const reason = String(skipReason ?? "").trim();
    // A silent skip would look like coverage. It needs a reason and, later, a
    // LEAD's acceptance before the inspection can finish.
    if (reason === "") {
      return fail("Tell us why you're skipping that room.", "SKIP_REASON_REQUIRED");
    }
    patch.skipped_at = now;
    patch.skip_reason = reason.slice(0, 300);
    patch.skipped_by_participant_id = ctx.participant.id;
    patch.assigned_participant_id = null;
    patch.claimed_at = null;
    patch.claim_expires_at = null;
  } else {
    // Reverting to an open status must clear EVERY skip field. Leaving
    // skip_accepted_at set while status is no longer SKIPPED violates
    // inspection_room_skip_accept_coherent and the update would be rejected —
    // so un-skipping an already-accepted room would fail with a constraint
    // error rather than a message.
    patch.completed_at = null;
    patch.skipped_at = null;
    patch.skip_reason = null;
    patch.skipped_by_participant_id = null;
    patch.skip_accepted_at = null;
    patch.skip_accepted_by_participant_id = null;
  }

  const { error } = await db
    .from("inspection_rooms")
    .update(patch)
    .eq("id", room.id);
  if (error) {
    console.error("[inspection] room status failed:", error.message);
    return fail("We couldn't update that room.");
  }
  return { ok: true };
}

/** A LEAD accepts a skipped room, unblocking completion. */
export async function acceptSkippedRoom(
  inspectionId: string,
  inspectionRoomId: string,
): Promise<ActionResult> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const ctx = await resolveInspectionContext(String(inspectionId ?? ""), userId);
  if (!ctx) return fail("We couldn't find that move-in.");
  if (!canManageInspection(ctx.participant)) {
    return fail("Only the lead can accept a skipped room.");
  }

  const db = supabaseAdmin();
  const { error } = await db
    .from("inspection_rooms")
    .update({
      skip_accepted_at: new Date().toISOString(),
      skip_accepted_by_participant_id: ctx.participant!.id,
    })
    .eq("id", String(inspectionRoomId ?? ""))
    .eq("inspection_id", ctx.inspection.id)
    .eq("status", "SKIPPED");

  if (error) {
    console.error("[inspection] accept skip failed:", error.message);
    return fail("We couldn't accept that skip.");
  }
  return { ok: true };
}

// ── Status transitions ─────────────────────────────────────────────────────

/**
 * Move the inspection along its state machine.
 *
 * There is no generic "PATCH status" here: the allowed graph is consulted first,
 * so COMPLETED -> IN_PROGRESS and CANCELLED -> anything are refused, and the
 * required timestamps are derived rather than accepted from the caller.
 */
/**
 * Open a Move-In for work: walk it to IN_PROGRESS.
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 * MEASURED on the founder's own record. `createPropertyInspection` writes a
 * DRAFT, and the dashboard gates every capture control on
 * `status === "IN_PROGRESS"`. Nothing in the product moved it, so a freshly
 * created Move-In was permanently inert: rooms listed, nothing to press, and
 * not even an explanation — the capture-off notice is gated on the same flag.
 *
 * ── AND WHY IT IS ONE CALL AND NOT TWO ─────────────────────────────────────
 * DRAFT → IN_PROGRESS is not a legal hop. The machine is DRAFT → READY →
 * IN_PROGRESS, deliberately, so "prepared" and "being worked on" stay
 * distinguishable. Asking the browser to make both calls is how you get a
 * record stranded in READY when the second one fails — the same shape as the
 * private rooms that were created but never assigned. The server walks it, or
 * it reports where it stopped.
 *
 * Every hop still goes through `transitionInspection`, so authority, the
 * transition table and the completeness rules are checked exactly once each and
 * are not duplicated here.
 */
export async function beginInspectionWork(
  inspectionId: string,
): Promise<ActionResult<{ status: InspectionStatus }>> {
  // DRAFT needs two hops, READY needs one, IN_PROGRESS is already there.
  for (const step of ["READY", "IN_PROGRESS"] as const) {
    const ctx = await resolveInspectionContext(String(inspectionId ?? ""), await currentUserId() ?? "");
    if (!ctx) return fail("We couldn't find that move-in.");
    const from = ctx.ref.status;
    if (from === "IN_PROGRESS") return { ok: true, data: { status: from } };
    // Skip a hop the record has already made rather than failing on it.
    if (!canTransition(from, step)) continue;
    const res = await transitionInspection(inspectionId, step);
    if (!res.ok) return res;
  }

  const final = await resolveInspectionContext(String(inspectionId ?? ""), await currentUserId() ?? "");
  if (!final) return fail("We couldn't find that move-in.");
  if (final.ref.status !== "IN_PROGRESS") {
    return fail("We couldn't open this move-in for work.", "NOT_OPENED");
  }
  return { ok: true, data: { status: final.ref.status } };
}

export async function transitionInspection(
  inspectionId: string,
  to: InspectionStatus,
): Promise<ActionResult<{ status: InspectionStatus }>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const ctx = await resolveInspectionContext(String(inspectionId ?? ""), userId);
  if (!ctx) return fail("We couldn't find that move-in.");
  if (!canManageInspection(ctx.participant)) {
    return fail("You don't have permission to change this move-in.");
  }

  const from = ctx.ref.status;
  if (!canTransition(from, to)) {
    return fail(`A move-in can't go from ${from} to ${to}.`, "INVALID_TRANSITION");
  }

  const db = supabaseAdmin();

  // Entering REVIEW requires the room workflow to actually be finished.
  if (to === "REVIEW") {
    const { data: rooms } = await db
      .from("inspection_rooms")
      .select("id, status, room_scope, skip_accepted_at")
      .eq("inspection_id", ctx.inspection.id);
    const completeness = evaluateCompleteness(
      (rooms ?? []).map((r) => ({
        id: r.id,
        status: r.status as InspectionRoomStatus,
        roomScope: r.room_scope as "SHARED" | "PRIVATE",
        skipAcceptedAt: r.skip_accepted_at,
      })),
    );
    if (!completeness.roomWorkflowComplete) {
      return fail(
        "Every room needs to be finished or an accepted skip first.",
        "ROOMS_INCOMPLETE",
      );
    }
  }

  const { error } = await db
    .from("property_inspections")
    .update({ status: to, ...timestampsForTransition(to, new Date()) })
    // Compare-and-set on the status we read, so two leads can't both transition.
    .eq("id", ctx.inspection.id)
    .eq("status", from);

  if (error) {
    console.error("[inspection] transition failed:", error.message);
    return fail("We couldn't update this move-in.");
  }

  await logAudit({
    action: "property_inspection.transitioned",
    actorId: userId,
    entityType: "property_inspection",
    entityId: ctx.inspection.id,
    metadata: { from, to },
  });

  return { ok: true, data: { status: to } };
}

// ── Read model (web identity wrapper) ──────────────────────────────────────

/**
 * Everything the WEB dashboard renders, resolved from the COOKIE session.
 *
 * A thin identity wrapper: it resolves `currentUserId()` and delegates to the
 * shared `getInspectionViewForUser` in `inspection-view.ts`, which the native
 * `/v1` route reaches with a bearer actor instead. It surfaces the SAME
 * `NOT_FOUND | READ_FAILED` outcome the shared reader returns — a signed-out
 * caller is NOT_FOUND (there is nothing to show), never a read fault — so the
 * page can tell "not yours / not there" from "a read broke". The projection and
 * the temporal gate live ONCE, there.
 */
export async function getInspectionView(
  inspectionId: string,
): Promise<InspectionViewOutcome> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, reason: "NOT_FOUND" };
  return getInspectionViewForUser(String(inspectionId ?? ""), userId);
}
