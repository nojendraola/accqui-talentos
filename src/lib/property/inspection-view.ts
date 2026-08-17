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
import {
  computeAcceptedPhotoCounts,
  type AcceptedPhotoRow,
} from "@/lib/property/evidence-counts";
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
  InspectionViewOutcome,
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

/**
 * Periodised private-room assignments for this property, WITH the read fault
 * surfaced.
 *
 * The web view must tell "this property has no private-room assignments" from
 * "the assignments read broke" — the latter would silently strip every
 * "Your room" / "Taken" label and quietly mis-state who a private room belongs
 * to. The COMMAND actions (claim/skip) instead take the []-collapsing wrapper
 * below, where an empty set already fails CLOSED to a safe "not yours" denial;
 * giving them this Result would be a signature change for no behaviour change.
 */
export async function loadRoomAssignmentsResult(
  propertyId: string,
): Promise<{ assignments: RoomAssignmentRef[]; readFailed: boolean }> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("room_occupancy_assignments")
    .select("room_id, property_occupancy_id, starts_on, ends_on")
    .eq("property_id", propertyId);
  if (error) return { assignments: [], readFailed: true };
  return {
    assignments: (data ?? []).map((a) => ({
      roomId: a.room_id,
      propertyOccupancyId: a.property_occupancy_id,
      startsOn: a.starts_on,
      endsOn: a.ends_on,
    })),
    readFailed: false,
  };
}

/** Periodised private-room assignments, collapsing a read fault to `[]`. */
export async function loadRoomAssignments(
  propertyId: string,
): Promise<RoomAssignmentRef[]> {
  return (await loadRoomAssignmentsResult(propertyId)).assignments;
}

/**
 * Ceiling for a single inspection's accepted-photo read. Set FAR above any
 * conceivable move-in — even a large HMO (tens of rooms × a full household × a
 * thorough per-room capture) is comfortably under this, so a legitimate record
 * never hits it. It bounds OUR OWN request and lets a runaway/abusive read fail
 * closed (READ_FAILED) rather than count against a partial set.
 *
 * It does NOT detect a PostgREST `db-max-rows` cap set *below* this ceiling — that
 * truncates server-side with no error, which a client length check cannot see.
 * Keeping `db-max-rows` unset (or above this) is a deployment invariant, not
 * something enforced here; none is configured today.
 */
const ACCEPTED_PHOTO_ROW_CAP = 50000;

/**
 * Accepted (READY) PHOTO evidence rows for an inspection, WITH the read fault
 * surfaced — reduced to ONLY the three columns the count decision needs.
 *
 * Never selects a path, filename, hash, timestamp or media id: the Hub discloses
 * a count and nothing else, so those columns never leave the database. The fault
 * is surfaced for the same reason the assignments read is — a failure here must
 * become READ_FAILED, because a silently empty result reads as the honest,
 * alarming-to-be-wrong "no photos saved" for every room. `subject_occupancy_id`
 * is loaded only to apply the private-room rule server-side; it is never returned
 * on the wire.
 */
export async function loadAcceptedPhotoRowsResult(
  inspectionId: string,
): Promise<{ rows: AcceptedPhotoRow[]; readFailed: boolean }> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("property_media")
    .select("inspection_room_id, room_scope_snapshot, subject_occupancy_id")
    .eq("inspection_id", inspectionId)
    .eq("media_type", "PHOTO")
    .eq("status", "READY")
    // Bound the read explicitly (this select scales with the whole inspection —
    // rooms × household × captures — unlike the naturally-small room/participant
    // reads). Reaching the ceiling is anomalous, never a legitimate move-in, so
    // we fail closed rather than count against a partial set. See
    // ACCEPTED_PHOTO_ROW_CAP for exactly what this does and does not guard.
    .limit(ACCEPTED_PHOTO_ROW_CAP);
  if (error) return { rows: [], readFailed: true };
  if ((data ?? []).length >= ACCEPTED_PHOTO_ROW_CAP) {
    console.error("[inspection] accepted-photo read hit the row cap — refusing a possibly-truncated count");
    return { rows: [], readFailed: true };
  }
  return {
    rows: (data ?? []).map((r) => ({
      inspectionRoomId: r.inspection_room_id,
      roomScopeSnapshot: r.room_scope_snapshot as "SHARED" | "PRIVATE",
      subjectOccupancyId: r.subject_occupancy_id,
    })),
    readFailed: false,
  };
}

// ── Web dashboard read (InspectionView) ────────────────────────────────────

/**
 * Everything the WEB dashboard renders, resolved server-side.
 *
 * Returns the SAME explicit outcome the native detail read does: NOT_FOUND for
 * anyone who fails the temporal gate (including a current occupant whose period
 * does not overlap this window), and READ_FAILED when a database read broke — so
 * a query fault is never dressed up as an empty, 0%-progress record, nor reported
 * as a 404. Identity is a PARAMETER: the cookie wrapper `getInspectionView`
 * resolves `currentUserId()` and calls in.
 */
export async function getInspectionViewForUser(
  inspectionId: string,
  userId: string,
): Promise<InspectionViewOutcome> {
  const { ctx, readFailed } = await resolveInspectionContextResult(
    String(inspectionId ?? ""),
    userId,
  );
  if (readFailed) return { ok: false, reason: "READ_FAILED" };
  if (!ctx) return { ok: false, reason: "NOT_FOUND" };

  const db = supabaseAdmin();
  const [
    { data: property, error: propertyError },
    { data: participantRows, error: participantError },
    { data: roomRows, error: roomError },
  ] = await Promise.all([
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
  // A fault on ANY of these three is READ_FAILED, never a silent []: an empty
  // rooms array reads as a real, fully-unconfigured 0%-progress inspection, and
  // an empty participant roster drops the private-room "Your room"/"Taken"
  // labels — both are a fabricated record shown as if it were the truth.
  if (propertyError || participantError || roomError) {
    console.error(
      "[inspection] view read failed:",
      propertyError?.message ?? participantError?.message ?? roomError?.message,
    );
    return { ok: false, reason: "READ_FAILED" };
  }

  // The private-room assignments read and the accepted-photo aggregate are
  // surfaced too: a fault in either would silently mis-state the record — the
  // assignments decide who a private room belongs to, and the photo aggregate
  // becomes each room's disclosed count, where a silently empty result reads as
  // the honest-but-wrong "no photos saved" for every room.
  const [
    { assignments, readFailed: assignmentsFailed },
    { rows: photoRows, readFailed: photosFailed },
  ] = await Promise.all([
    loadRoomAssignmentsResult(ctx.inspection.property_id),
    loadAcceptedPhotoRowsResult(ctx.inspection.id),
  ]);
  if (assignmentsFailed) {
    console.error("[inspection] view read failed: room assignments");
    return { ok: false, reason: "READ_FAILED" };
  }
  if (photosFailed) {
    console.error("[inspection] view read failed: accepted photo counts");
    return { ok: false, reason: "READ_FAILED" };
  }

  const participants = (participantRows ?? []) as ParticipantRow[];
  const rooms = (roomRows ?? []) as InspectionRoomRow[];

  // Per-room disclosable accepted-photo count — HOUSEHOLD for SHARED rooms,
  // assigned-occupant-only for PRIVATE (null for anyone else). Computed on the
  // server; the client never aggregates. Keyed by inspection_rooms.id.
  const photoCounts = computeAcceptedPhotoCounts(
    photoRows,
    rooms.map((r) => ({
      id: r.id,
      propertyRoomId: r.property_room_id,
      scope: r.room_scope as "SHARED" | "PRIVATE",
    })),
    { occupancyId: ctx.occupancy.id },
    assignments,
    ctx.ref,
  );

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
        acceptedPhotoCount: photoCounts.get(r.id) ?? null,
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
    ok: true,
    data: {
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
    },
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

  // The accepted-photo count is a SERVER decision (household for SHARED,
  // assigned-occupant-only for PRIVATE), so the native path — which otherwise
  // sends assignedParticipantId and lets the client decide "mine" — must load
  // the assignments here to apply the private-room rule itself. Both reads are
  // surfaced: a fault becomes READ_FAILED, never a silent 0/null that would read
  // as "no photos saved". `subject_occupancy_id` stays server-side.
  const [assignmentsResult, photosResult] = await Promise.all([
    loadRoomAssignmentsResult(ctx.inspection.property_id),
    loadAcceptedPhotoRowsResult(ctx.inspection.id),
  ]);
  if (assignmentsResult.readFailed) {
    console.error("[inspection] detail read failed: room assignments");
    return { ok: false, reason: "READ_FAILED" };
  }
  if (photosResult.readFailed) {
    console.error("[inspection] detail read failed: accepted photo counts");
    return { ok: false, reason: "READ_FAILED" };
  }

  const photoCounts = computeAcceptedPhotoCounts(
    photosResult.rows,
    rooms.flatMap((r) =>
      isRoomScope(r.room_scope)
        ? [{ id: r.id, propertyRoomId: r.property_room_id, scope: r.room_scope }]
        : [],
    ),
    { occupancyId: ctx.occupancy.id },
    assignmentsResult.assignments,
    ctx.ref,
  );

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
          acceptedPhotoCount: photoCounts.get(r.id) ?? null,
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
