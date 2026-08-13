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
import { isBetaCohortMember } from "@/lib/property/beta-cohort";
import type { Database } from "@/lib/supabase/types";
import {
  acceptsRoomWork,
  canTransition,
  claimExpiryFrom,
  defaultInspectionWindow,
  evaluateClaim,
  timestampsForTransition,
  validateInspectionWindow,
  type InspectionRoomStatus,
  type InspectionStatus,
} from "@/lib/property/inspection";
import {
  canManageInspection,
  canParticipateInInspection,
  canUpdateInspectionRoom,
  canViewInspectionSetup,
  isOccupancyAssignedToPrivateRoomAtInspection,
  type InspectionRef,
  type OccupancyRef,
  type ParticipantRef,
  type RoomAssignmentRef,
} from "@/lib/property/inspection-access";
import {
  evaluateCompleteness,
  getInspectionProgress,
  type InspectionProgress,
  type InspectionRoomLike,
} from "@/lib/property/inspection-progress";
import { getPropertyAuthority } from "@/lib/property/access";
import type { OccupancyStatus } from "@/lib/property/occupancy";

type InspectionRow = Database["public"]["Tables"]["property_inspections"]["Row"];
type ParticipantRow = Database["public"]["Tables"]["inspection_participants"]["Row"];
type InspectionRoomRow = Database["public"]["Tables"]["inspection_rooms"]["Row"];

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

/** timestamptz -> ISO calendar date, for period arithmetic. */
function toIsoDate(ts: string): string {
  return new Date(ts).toISOString().slice(0, 10);
}

/**
 * The inspection window's last COVERED day.
 *
 * window_ends_at is an EXCLUSIVE instant, and the period helpers take an
 * INCLUSIVE last day — so the answer is the date of the last moment inside the
 * window, i.e. (end - 1ms). Subtracting a whole day instead would under-grant by
 * one day whenever the window does not end exactly at midnight, which is always,
 * because windows are created at now() + 14 days.
 *
 * The DATABASE is authoritative here: inspection_participant_guard() and
 * can_view_property_inspection() compare the real tstzrange against
 * occupancy_period() in Europe/London. This conversion exists so the service can
 * answer with a useful message first, and it is deliberately no LOOSER than the
 * database — at a timezone boundary it may deny a day the database would allow,
 * which fails closed.
 */
function windowEndsOn(windowEndsAt: string): string {
  return new Date(Date.parse(windowEndsAt) - 1).toISOString().slice(0, 10);
}

function toInspectionRef(row: InspectionRow): InspectionRef {
  return {
    id: row.id,
    propertyId: row.property_id,
    status: row.status as InspectionStatus,
    windowStartsOn: toIsoDate(row.window_starts_at),
    windowEndsOn: windowEndsOn(row.window_ends_at),
  };
}

// ── Shared resolution ──────────────────────────────────────────────────────

interface InspectionContext {
  inspection: InspectionRow;
  ref: InspectionRef;
  occupancy: OccupancyRef;
  participant: ParticipantRef | null;
}

/**
 * Resolve the caller's standing on an inspection.
 *
 * This is the single choke point every action goes through. It re-reads the
 * inspection from its id, resolves the caller's own occupancy at THAT
 * inspection's property (never trusting a supplied propertyId), and applies the
 * temporal test. An IDOR attempt with someone else's inspectionId therefore
 * fails here rather than deeper in.
 */
async function resolveInspectionContext(
  inspectionId: string,
  userId: string,
): Promise<InspectionContext | null> {
  const db = supabaseAdmin();

  const { data: inspection } = await db
    .from("property_inspections")
    .select("*")
    .eq("id", inspectionId)
    .maybeSingle();
  if (!inspection) return null;

  // Authority is resolved from the INSPECTION's property, not from any id the
  // caller supplied.
  const authority = await getPropertyAuthority(inspection.property_id, userId);
  if (!authority.occupancy || !authority.canRead) return null;

  const occupancy: OccupancyRef = {
    id: authority.occupancy.id,
    propertyId: authority.occupancy.property_id,
    status: authority.occupancy.status as OccupancyStatus,
    startsOn: authority.occupancy.starts_on,
    endsOn: authority.occupancy.ends_on,
  };

  const ref = toInspectionRef(inspection);
  // THE temporal gate. A later occupant fails here.
  if (!canViewInspectionSetup(occupancy, ref)) return null;

  const { data: participantRow } = await db
    .from("inspection_participants")
    .select("*")
    .eq("inspection_id", inspectionId)
    .eq("property_occupancy_id", occupancy.id)
    .maybeSingle();

  const participant: ParticipantRef | null = participantRow
    ? {
        id: participantRow.id,
        inspectionId: participantRow.inspection_id,
        propertyOccupancyId: participantRow.property_occupancy_id,
        role: participantRow.role as ParticipantRef["role"],
        status: participantRow.status as ParticipantRef["status"],
      }
    : null;

  return { inspection, ref, occupancy, participant };
}

/** Periodised private-room assignments for this property. */
async function loadRoomAssignments(
  propertyId: string,
): Promise<RoomAssignmentRef[]> {
  const db = supabaseAdmin();
  const { data } = await db
    .from("room_occupancy_assignments")
    .select("room_id, property_occupancy_id, starts_on, ends_on")
    .eq("property_id", propertyId);
  return (data ?? []).map((a) => ({
    roomId: a.room_id,
    propertyOccupancyId: a.property_occupancy_id,
    startsOn: a.starts_on,
    endsOn: a.ends_on,
  }));
}

// ── Creation ───────────────────────────────────────────────────────────────

export interface CreateInspectionData {
  inspectionId: string;
  roomCount: number;
}

/**
 * Create the property's Move-In inspection.
 *
 * The browser supplies ONE thing: which property. Everything else — the
 * occupancy, the window, the type, the status, the LEAD participant, the room
 * snapshot — is server-determined. There is deliberately no way for a caller to
 * choose a window, a type outside MOVE_IN, or another person's occupancy.
 *
 * Atomic: the three inserts happen inside one RPC, because a half-created
 * inspection would trip the one-live-per-property index and block every retry.
 */
export async function createPropertyInspection(
  propertyId: string,
): Promise<ActionResult<CreateInspectionData>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");
  // Founder beta. Starting a Move-In is the act that opens the capture surface,
  // and capture is a GLOBAL flag with no cohort of its own — so this is where
  // "controlled beta" has to be enforced. Same message as an ordinary
  // permission failure: a prober learns they cannot, not that a beta exists.
  if (!(await isBetaCohortMember(userId))) {
    return fail("Accqui Move-In isn't available on your account yet.", "NOT_IN_BETA");
  }

  const authority = await getPropertyAuthority(String(propertyId ?? ""), userId);
  if (!authority.occupancy || !authority.canManage) {
    return fail("You don't have permission to start a move-in here.");
  }

  const db = supabaseAdmin();
  const { data: property } = await db
    .from("properties")
    .select("id, status, jurisdiction")
    .eq("id", propertyId)
    .maybeSingle();
  if (!property) return fail("We couldn't find that property.");

  // Lifecycle, not authorization: an ARCHIVED property keeps its history
  // readable but takes no new work.
  if (property.status !== "ACTIVE") {
    return fail("That property is archived.", "PROPERTY_ARCHIVED");
  }
  // Jurisdiction is READ from the property, never re-inferred from the address.
  if (property.jurisdiction !== "ENGLAND") {
    return fail(
      "Accqui Move-In is currently available for properties in England.",
      "UNSUPPORTED_JURISDICTION",
    );
  }

  const { count: roomCount } = await db
    .from("property_rooms")
    .select("id", { count: "exact", head: true })
    .eq("property_id", propertyId)
    .eq("status", "ACTIVE");
  if ((roomCount ?? 0) === 0) {
    return fail("Add some rooms before starting the move-in.", "NO_ROOMS");
  }

  // Window is computed server-side and re-validated against the same bounds the
  // database enforces.
  const now = new Date();
  const win = defaultInspectionWindow(now);
  const check = validateInspectionWindow(win.startsAt, win.endsAt);
  if (!check.ok) return fail(check.reason, check.code);

  const { data: inspectionId, error } = await db.rpc(
    "create_property_inspection",
    {
      p_property_id: propertyId,
      p_occupancy_id: authority.occupancy.id,
      p_window_starts_at: win.startsAt.toISOString(),
      p_window_ends_at: win.endsAt.toISOString(),
    },
  );

  if (error || !inspectionId) {
    // 23505 here means a live move-in already exists for this property.
    console.error("[inspection] create failed:", error?.message);
    if (error?.code === "23505") {
      return fail("This property already has a move-in under way.", "ALREADY_LIVE");
    }
    return fail("We couldn't start that move-in. Please try again.");
  }

  await logAudit({
    action: "property_inspection.created",
    actorId: userId,
    entityType: "property_inspection",
    entityId: String(inspectionId),
    metadata: { property_id: propertyId, room_count: roomCount ?? 0 },
  });

  return {
    ok: true,
    data: { inspectionId: String(inspectionId), roomCount: roomCount ?? 0 },
  };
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

// ── Read model ─────────────────────────────────────────────────────────────

export interface InspectionRoomView {
  id: string;
  propertyRoomId: string;
  displayName: string;
  roomType: string;
  scope: "SHARED" | "PRIVATE";
  status: InspectionRoomStatus;
  /** Display label for the private room's occupant, or null for shared rooms. */
  assignedOccupantLabel: string | null;
  /** True when the VIEWER is the assigned occupant of this private room. */
  isYours: boolean;
  claimedByParticipantId: string | null;
  claimExpiresAt: string | null;
  skipReason: string | null;
  skipAcceptedAt: string | null;
}

export interface InspectionParticipantView {
  id: string;
  occupancyId: string;
  role: ParticipantRef["role"];
  status: ParticipantRef["status"];
  isYou: boolean;
}

export interface InspectionView {
  id: string;
  propertyId: string;
  propertyAddress: string;
  status: InspectionStatus;
  windowStartsAt: string;
  windowEndsAt: string;
  progress: InspectionProgress;
  roomWorkflowComplete: boolean;
  participants: InspectionParticipantView[];
  rooms: InspectionRoomView[];
  viewerParticipantId: string | null;
  viewerCanManage: boolean;
}

/**
 * Everything the dashboard renders, resolved server-side.
 *
 * Returns null for anyone who fails the temporal gate — including a current
 * occupant of the same property whose occupancy does not overlap this
 * inspection's window.
 */
export async function getInspectionView(
  inspectionId: string,
): Promise<InspectionView | null> {
  const userId = await currentUserId();
  if (!userId) return null;

  const ctx = await resolveInspectionContext(String(inspectionId ?? ""), userId);
  if (!ctx) return null;

  const db = supabaseAdmin();
  const [{ data: property }, { data: participantRows }, { data: roomRows }] =
    await Promise.all([
      db
        .from("properties")
        .select("normalized_address")
        .eq("id", ctx.inspection.property_id)
        .maybeSingle(),
      db
        .from("inspection_participants")
        .select("*")
        .eq("inspection_id", ctx.inspection.id)
        .order("joined_at", { ascending: true }),
      db
        .from("inspection_rooms")
        .select("*")
        .eq("inspection_id", ctx.inspection.id),
    ]);

  const participants = (participantRows ?? []) as ParticipantRow[];
  const rooms = (roomRows ?? []) as InspectionRoomRow[];
  const assignments = await loadRoomAssignments(ctx.inspection.property_id);

  // Map occupancy -> participant so a private room can name its occupant
  // without exposing anything beyond who is in this household already.
  const occupancyToParticipant = new Map(
    participants.map((p) => [p.property_occupancy_id, p]),
  );

  const roomViews: InspectionRoomView[] = rooms
    .map((r) => {
      const assignment =
        r.room_scope === "PRIVATE"
          ? assignments.find(
              (a) =>
                a.roomId === r.property_room_id &&
                // Only an assignment overlapping THIS window is meaningful.
                isOccupancyAssignedToPrivateRoomAtInspection(
                  a.propertyOccupancyId,
                  r.property_room_id,
                  assignments,
                  ctx.ref,
                ),
            )
          : undefined;
      const isYours = assignment?.propertyOccupancyId === ctx.occupancy.id;
      return {
        id: r.id,
        propertyRoomId: r.property_room_id,
        displayName: r.display_name_snapshot,
        roomType: r.room_type_snapshot,
        scope: r.room_scope as "SHARED" | "PRIVATE",
        status: r.status as InspectionRoomStatus,
        assignedOccupantLabel: assignment
          ? occupancyToParticipant.has(assignment.propertyOccupancyId)
            ? isYours
              ? "Your room"
              : "Taken"
            : null
          : null,
        isYours,
        claimedByParticipantId: r.assigned_participant_id,
        claimExpiresAt: r.claim_expires_at,
        skipReason: r.skip_reason,
        skipAcceptedAt: r.skip_accepted_at,
      };
    })
    .sort((a, b) => {
      if (a.scope !== b.scope) return a.scope === "SHARED" ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

  const roomLikes: InspectionRoomLike[] = rooms.map((r) => ({
    id: r.id,
    status: r.status as InspectionRoomStatus,
    roomScope: r.room_scope as "SHARED" | "PRIVATE",
    skipAcceptedAt: r.skip_accepted_at,
  }));

  return {
    id: ctx.inspection.id,
    propertyId: ctx.inspection.property_id,
    propertyAddress: property?.normalized_address ?? "",
    status: ctx.ref.status,
    windowStartsAt: ctx.inspection.window_starts_at,
    windowEndsAt: ctx.inspection.window_ends_at,
    progress: getInspectionProgress(roomLikes),
    roomWorkflowComplete: evaluateCompleteness(roomLikes).roomWorkflowComplete,
    participants: participants.map((p) => ({
      id: p.id,
      occupancyId: p.property_occupancy_id,
      role: p.role as ParticipantRef["role"],
      status: p.status as ParticipantRef["status"],
      isYou: p.property_occupancy_id === ctx.occupancy.id,
    })),
    rooms: roomViews,
    viewerParticipantId: ctx.participant?.id ?? null,
    viewerCanManage: canManageInspection(ctx.participant),
  };
}
