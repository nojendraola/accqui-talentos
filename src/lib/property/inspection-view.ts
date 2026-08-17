import "server-only";

// Reading a Move-In Record for an ALREADY-VERIFIED caller — no cookie, ever.
//
// ── WHY THIS IS NOT IN inspection-actions.ts ───────────────────────────────
// `getInspectionView` used to live in the "use server" actions file and resolved
// its caller from the cookie session on its first line. The native `/v1` route
// has no cookie and must never read one (`src/lib/auth/actor.ts` explains why at
// length: native clients share an origin with the web app, so a cookie would
// authenticate exactly the requests we must refuse). Two callers needing the
// same authority checks with two different identity sources is the situation
// where a second, weaker copy of the checks appears — so identity is a PARAMETER
// here and nothing in this file can discover it. The web action resolves the
// cookie user and calls in; the `/v1` route resolves the bearer actor and calls
// in. `resolveInspectionContext` — the temporal choke point every inspection
// action goes through — moved here too, because a "use server" module's
// functions cannot be imported by a route handler at all.
//
// ── SERVICE ROLE, SO THE IN-CODE CHECK IS THE BOUNDARY ─────────────────────
// Every read runs on the service role, which bypasses RLS. The occupancy +
// temporal test in `resolveInspectionContext` IS the boundary, not a friendly
// pre-flight (AGENTS.md: a missing check is a missing boundary).

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import {
  canManageInspection,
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
  type InspectionRoomLike,
} from "@/lib/property/inspection-progress";
import { getPropertyAuthority } from "@/lib/property/access";
import type { OccupancyStatus } from "@/lib/property/occupancy";
import {
  isInspectionStatus,
  isInspectionType,
  type InspectionRoomStatus,
  type InspectionStatus,
  type ParticipantRole,
  type ParticipantStatus,
} from "@/lib/property/inspection";
import { isRoomScope, isRoomType } from "@/lib/property/rooms";
import type {
  InspectionDetail,
  InspectionDetailOutcome,
  InspectionParticipant,
  InspectionParticipantView,
  InspectionRoom,
  InspectionRoomView,
  InspectionView,
} from "@/lib/property/inspection-view-types";

type InspectionRow = Database["public"]["Tables"]["property_inspections"]["Row"];
type ParticipantRow = Database["public"]["Tables"]["inspection_participants"]["Row"];
type InspectionRoomRow = Database["public"]["Tables"]["inspection_rooms"]["Row"];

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

export interface InspectionContext {
  inspection: InspectionRow;
  ref: InspectionRef;
  occupancy: OccupancyRef;
  participant: ParticipantRef | null;
}

/**
 * `resolveInspectionContext` with the reason it produced NO context surfaced.
 *
 * `readFailed` is true only when a database read ERRORED — distinct from a
 * genuine miss (no such inspection, or the caller has no overlapping occupancy),
 * which returns `{ ctx: null, readFailed: false }`. The native detail read needs
 * that distinction to answer 500-retryable rather than 404-not-there when the
 * database, not the caller's standing, is the problem. `getPropertyAuthority`
 * still collapses its own read faults to "no occupancy" (a NOT_FOUND) exactly as
 * `getPropertyDetail` accepts — this surfaces the two reads THIS function owns.
 */
async function resolveInspectionContextResult(
  inspectionId: string,
  userId: string,
): Promise<{ ctx: InspectionContext | null; readFailed: boolean }> {
  const db = supabaseAdmin();

  const { data: inspection, error: inspectionError } = await db
    .from("property_inspections")
    .select("*")
    .eq("id", inspectionId)
    .maybeSingle();
  if (inspectionError) return { ctx: null, readFailed: true };
  if (!inspection) return { ctx: null, readFailed: false };

  // Authority is resolved from the INSPECTION's property, not from any id the
  // caller supplied.
  const authority = await getPropertyAuthority(inspection.property_id, userId);
  if (!authority.occupancy || !authority.canRead) return { ctx: null, readFailed: false };

  const occupancy: OccupancyRef = {
    id: authority.occupancy.id,
    propertyId: authority.occupancy.property_id,
    status: authority.occupancy.status as OccupancyStatus,
    startsOn: authority.occupancy.starts_on,
    endsOn: authority.occupancy.ends_on,
  };

  const ref = toInspectionRef(inspection);
  // THE temporal gate. A later occupant fails here.
  if (!canViewInspectionSetup(occupancy, ref)) return { ctx: null, readFailed: false };

  const { data: participantRow, error: participantError } = await db
    .from("inspection_participants")
    .select("*")
    .eq("inspection_id", inspectionId)
    .eq("property_occupancy_id", occupancy.id)
    .maybeSingle();
  if (participantError) return { ctx: null, readFailed: true };

  const participant: ParticipantRef | null = participantRow
    ? {
        id: participantRow.id,
        inspectionId: participantRow.inspection_id,
        propertyOccupancyId: participantRow.property_occupancy_id,
        role: participantRow.role as ParticipantRef["role"],
        status: participantRow.status as ParticipantRef["status"],
      }
    : null;

  return { ctx: { inspection, ref, occupancy, participant }, readFailed: false };
}

/**
 * Resolve the caller's standing on an inspection, or `null`.
 *
 * The single choke point the inspection ACTIONS go through. It re-reads the
 * inspection from its id, resolves the caller's own occupancy at THAT
 * inspection's property (never trusting a supplied propertyId), and applies the
 * temporal test. An IDOR attempt with someone else's inspectionId fails here.
 *
 * `null` for both "not there / not yours" AND a read fault — the actions have
 * always collapsed the two, and this thin wrapper keeps that behaviour byte for
 * byte. Callers that must tell them apart use `resolveInspectionContextResult`.
 */
export async function resolveInspectionContext(
  inspectionId: string,
  userId: string,
): Promise<InspectionContext | null> {
  return (await resolveInspectionContextResult(inspectionId, userId)).ctx;
}

/** Periodised private-room assignments for this property. */
export async function loadRoomAssignments(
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

// ── Web dashboard read (InspectionView) ────────────────────────────────────

/**
 * Everything the WEB dashboard renders, resolved server-side.
 *
 * Returns null for anyone who fails the temporal gate — including a current
 * occupant of the same property whose occupancy does not overlap this
 * inspection's window. Identity is a PARAMETER: the cookie wrapper
 * `getInspectionView` resolves `currentUserId()` and calls in.
 */
export async function getInspectionViewForUser(
  inspectionId: string,
  userId: string,
): Promise<InspectionView | null> {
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
      role: p.role as InspectionParticipantView["role"],
      status: p.status as InspectionParticipantView["status"],
      isYou: p.property_occupancy_id === ctx.occupancy.id,
    })),
    rooms: roomViews,
    viewerParticipantId: ctx.participant?.id ?? null,
    viewerCanManage: canManageInspection(ctx.participant),
  };
}

// ── Native `/v1` read (InspectionDetail) ───────────────────────────────────

/**
 * The `/v1/inspections/{id}` projection, for an ALREADY-VERIFIED bearer actor.
 *
 * A DIFFERENT, narrower projection than `InspectionView` on purpose (see
 * `inspection-view-types.ts`): no address, no server-computed progress, no
 * "mine" label. It carries `viewerParticipantId` plus each room's
 * `assignedParticipantId` and lets the client decide which room is theirs, and
 * it adds the per-inspection facts a versioned client needs — `inspectionType`,
 * `inspectionContractVersion`, and the lifecycle timestamps — all already on the
 * resolved row, so there is NO extra query.
 *
 * FAIL CLOSED on the closed wire enums. `scope` and `type` are snapshotted at
 * creation and could predate a later enum revision — a value we cannot classify
 * OMITS that room (never a guess: a private room arriving "shared" is the exact
 * bug the no-default rule exists to prevent). An unclassifiable inspection
 * status/type refuses the whole read as READ_FAILED, because a value outside a
 * closed enum throws while a generated client parses it.
 */
export async function getInspectionDetailForUser(
  inspectionId: string,
  userId: string,
): Promise<InspectionDetailOutcome> {
  const { ctx, readFailed } = await resolveInspectionContextResult(
    String(inspectionId ?? ""),
    userId,
  );
  if (readFailed) return { ok: false, reason: "READ_FAILED" };
  if (!ctx) return { ok: false, reason: "NOT_FOUND" };

  // Top-level closed enums. CHECK-constrained in 0029, so a row failing these
  // cannot exist — guarded anyway, because the honest answer to "we cannot
  // classify this record" is a refusal (READ_FAILED), not a cast that ships a
  // value a generated client throws on.
  const inspectionType = ctx.inspection.inspection_type;
  const status = ctx.inspection.status;
  if (!isInspectionType(inspectionType) || !isInspectionStatus(status)) {
    console.error("[inspection] detail read: unclassifiable inspection row", ctx.inspection.id);
    return { ok: false, reason: "READ_FAILED" };
  }

  const db = supabaseAdmin();
  const [
    { data: participantRows, error: participantError },
    { data: roomRows, error: roomError },
  ] = await Promise.all([
    db
      .from("inspection_participants")
      .select("*")
      .eq("inspection_id", ctx.inspection.id)
      .order("joined_at", { ascending: true }),
    db.from("inspection_rooms").select("*").eq("inspection_id", ctx.inspection.id),
  ]);

  if (participantError || roomError) {
    console.error(
      "[inspection] detail read failed:",
      participantError?.message ?? roomError?.message,
    );
    return { ok: false, reason: "READ_FAILED" };
  }

  const participants = (participantRows ?? []) as ParticipantRow[];
  const rooms = (roomRows ?? []) as InspectionRoomRow[];

  const roomViews: InspectionRoom[] = rooms
    .flatMap((r) => {
      // FAIL CLOSED, per room. `scope` and `type` snapshots predate no default
      // anywhere; a value we cannot recognise is OMITTED rather than published
      // with a plausible one.
      if (!isRoomScope(r.room_scope) || !isRoomType(r.room_type_snapshot)) {
        console.error("[inspection] detail read: unclassifiable room omitted", r.id);
        return [];
      }
      return [
        {
          id: r.id,
          inspectionId: r.inspection_id,
          propertyRoomId: r.property_room_id,
          displayName: r.display_name_snapshot,
          roomType: r.room_type_snapshot,
          roomScope: r.room_scope,
          status: r.status as InspectionRoomStatus,
          assignedParticipantId: r.assigned_participant_id,
          claimExpiresAt: r.claim_expires_at,
          skipReason: r.skip_reason,
        },
      ];
    })
    // Deterministic ordering: SHARED first, then displayName — the same order
    // the web view uses, so two identical requests never swap two rooms.
    .sort((a, b) => {
      if (a.roomScope !== b.roomScope) return a.roomScope === "SHARED" ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

  const participantViews: InspectionParticipant[] = participants.map((p) => ({
    id: p.id,
    inspectionId: p.inspection_id,
    occupancyId: p.property_occupancy_id,
    role: p.role as ParticipantRole,
    status: p.status as ParticipantStatus,
  }));

  const detail: InspectionDetail = {
    id: ctx.inspection.id,
    propertyId: ctx.inspection.property_id,
    inspectionType,
    status,
    inspectionContractVersion: ctx.inspection.inspection_contract_version,
    windowStartsAt: ctx.inspection.window_starts_at,
    windowEndsAt: ctx.inspection.window_ends_at,
    startedAt: ctx.inspection.started_at,
    completedAt: ctx.inspection.completed_at,
    cancelledAt: ctx.inspection.cancelled_at,
    rooms: roomViews,
    participants: participantViews,
    viewerParticipantId: ctx.participant?.id ?? null,
  };

  return { ok: true, data: detail };
}
