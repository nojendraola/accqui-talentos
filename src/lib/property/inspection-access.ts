// Inspection access rules — the temporal ones.
//
// Pure module: no I/O. These are the predicates that decide who may see and do
// what, expressed so they can be unit tested independently of the database. The
// database enforces the same rules (0029 triggers + can_view_property_inspection);
// these exist so the service layer can answer with a useful message, and so the
// boundary cases are pinned by tests.
//
// THE PRINCIPLE, in one line: property identity alone is never sufficient. Every
// answer below is a function of a PERIOD overlapping a WINDOW.
//
// Deliberately several small helpers rather than one can_access_inspection():
// a single mega-predicate is where "participant once = everything forever"
// quietly gets encoded.

import {
  periodsOverlap,
  canReadProperty,
  type IsoDate,
  type OccupancyStatus,
} from "./occupancy";
import type {
  InspectionStatus,
  ParticipantRole,
  ParticipantStatus,
} from "./inspection";

/** An occupancy, reduced to what any access decision actually needs. */
export interface OccupancyRef {
  id: string;
  propertyId: string;
  status: OccupancyStatus;
  startsOn: IsoDate;
  endsOn: IsoDate | null;
}

/** An inspection, reduced to what access decisions need. */
export interface InspectionRef {
  id: string;
  propertyId: string;
  status: InspectionStatus;
  /** ISO calendar dates derived from the window instants, for period maths. */
  windowStartsOn: IsoDate;
  windowEndsOn: IsoDate;
}

export interface ParticipantRef {
  id: string;
  inspectionId: string;
  propertyOccupancyId: string;
  role: ParticipantRole;
  status: ParticipantStatus;
}

/** A periodised private-room assignment. */
export interface RoomAssignmentRef {
  roomId: string;
  propertyOccupancyId: string;
  startsOn: IsoDate;
  endsOn: IsoDate | null;
}

// ── The core temporal test ─────────────────────────────────────────────────

/**
 * Does this occupancy's period overlap this inspection's window?
 *
 * THE rule that closes the Prompt 0.2 blocker. An occupant who arrives after an
 * inspection's window has closed does not overlap it, and therefore never
 * becomes eligible for it — regardless of the fact that they now live at the
 * same property, and regardless of overlapping the earlier occupants.
 *
 * The inspection window is treated as a closed-start/exclusive-end period in the
 * same half-open style as occupancy periods, so a window ending on the day an
 * occupancy begins does not count as co-presence.
 */
export function occupancyOverlapsInspection(
  occupancy: Pick<OccupancyRef, "startsOn" | "endsOn">,
  inspection: Pick<InspectionRef, "windowStartsOn" | "windowEndsOn">,
): boolean {
  return periodsOverlap(
    { startsOn: occupancy.startsOn, endsOn: occupancy.endsOn },
    // windowEndsOn is the last day the window covers, matching the inclusive
    // ends_on convention used everywhere else in this domain.
    { startsOn: inspection.windowStartsOn, endsOn: inspection.windowEndsOn },
  );
}

// ── Eligibility ────────────────────────────────────────────────────────────

export type EligibilityDecision =
  | { ok: true }
  | { ok: false; code: EligibilityRejection; reason: string };

export type EligibilityRejection =
  | "WRONG_PROPERTY"
  | "OCCUPANCY_NOT_READABLE"
  | "NO_TEMPORAL_OVERLAP"
  | "INSPECTION_CLOSED";

/**
 * May this occupancy be added as an ordinary participant?
 *
 * Note there is no tenancy comparison anywhere. A room-by-room HMO's three
 * occupants hold three different tenancy_ids at one property and must all be
 * eligible for the same inspection; filtering by tenancy would silo them.
 */
export function canParticipateInInspection(
  occupancy: OccupancyRef,
  inspection: InspectionRef,
): EligibilityDecision {
  if (occupancy.propertyId !== inspection.propertyId) {
    return {
      ok: false,
      code: "WRONG_PROPERTY",
      reason: "That person doesn't live at this property.",
    };
  }
  if (!canReadProperty(occupancy.status)) {
    // PENDING (invited, not accepted) and REVOKED occupancies are not people
    // who can take part. ENDED deliberately still can — a former housemate
    // remains part of the record they helped make.
    return {
      ok: false,
      code: "OCCUPANCY_NOT_READABLE",
      reason: "That occupancy isn't active.",
    };
  }
  if (!occupancyOverlapsInspection(occupancy, inspection)) {
    return {
      ok: false,
      code: "NO_TEMPORAL_OVERLAP",
      reason:
        "They weren't living here during this move-in, so they can't join it.",
    };
  }
  if (inspection.status === "COMPLETED" || inspection.status === "CANCELLED") {
    return {
      ok: false,
      code: "INSPECTION_CLOSED",
      reason: "This move-in is already finished.",
    };
  }
  return { ok: true };
}

/**
 * May this occupancy VIEW the inspection's setup state (rooms, participants,
 * progress)?
 *
 * Same temporal test as participation, but does NOT require being a participant:
 * a housemate who hasn't joined yet should still see that the move-in exists.
 * It is explicitly NOT an evidence grant — evidence access, when it lands, will
 * be strictly narrower.
 */
export function canViewInspectionSetup(
  occupancy: OccupancyRef,
  inspection: InspectionRef,
): boolean {
  return (
    occupancy.propertyId === inspection.propertyId &&
    canReadProperty(occupancy.status) &&
    occupancyOverlapsInspection(occupancy, inspection)
  );
}

/** May this participant manage the inspection (add people, transition status)? */
export function canManageInspection(participant: ParticipantRef | null): boolean {
  return (
    participant !== null &&
    participant.role === "LEAD" &&
    participant.status === "ACTIVE"
  );
}

/** May this participant do room work at all? */
export function canDoRoomWork(participant: ParticipantRef | null): boolean {
  return participant !== null && participant.status === "ACTIVE";
}

// ── Private rooms ──────────────────────────────────────────────────────────

/**
 * Is this occupancy the assigned occupant of this private room, FOR THIS
 * INSPECTION'S WINDOW?
 *
 * The temporal comparison is the whole point. Asking "who is assigned this room
 * now?" would let a bedroom changing hands reach backwards into a running or
 * historical inspection — the new occupant would inherit authority over the
 * previous occupant's room work. The assignment period must overlap the
 * inspection window instead.
 *
 * Back-to-back assignments therefore do NOT both qualify: an assignment ending
 * the day before the window opens does not overlap it.
 */
export function isOccupancyAssignedToPrivateRoomAtInspection(
  occupancyId: string,
  roomId: string,
  assignments: readonly RoomAssignmentRef[],
  inspection: Pick<InspectionRef, "windowStartsOn" | "windowEndsOn">,
): boolean {
  return assignments.some(
    (a) =>
      a.roomId === roomId &&
      a.propertyOccupancyId === occupancyId &&
      periodsOverlap(
        { startsOn: a.startsOn, endsOn: a.endsOn },
        { startsOn: inspection.windowStartsOn, endsOn: inspection.windowEndsOn },
      ),
  );
}

export interface RoomClaimContext {
  roomScope: "SHARED" | "PRIVATE";
  propertyRoomId: string;
  participant: ParticipantRef | null;
  occupancyId: string;
  assignments: readonly RoomAssignmentRef[];
  inspection: InspectionRef;
}

/**
 * May this participant CHANGE THE STATUS of this room (complete it, skip it)?
 *
 * Separate from claiming, and it exists because the two were briefly conflated:
 * an UNCLAIMED private room has no assignee, so a holder-only check would let any
 * active participant mark a housemate's bedroom COMPLETE — or SKIPPED with a
 * reason attached to a room they were never entitled to touch. The private-room
 * test has to be applied here too, not only on the claim path.
 *
 * The database cannot enforce this one: a status change does not set an assignee,
 * so the claim trigger has nothing to check, and the service role carries no
 * actor identity. This is the enforcement point.
 */
export function canUpdateInspectionRoom(ctx: RoomClaimContext): EligibilityDecision {
  // Identical rules to claiming — participation, inspection state, and private
  // room ownership. Kept as its own named function so the two call sites cannot
  // drift apart again.
  return canClaimInspectionRoom(ctx);
}

/**
 * May this participant claim this room? Combines participation, inspection
 * state, and — for private rooms — temporal room assignment.
 *
 * Claims are workflow coordination. They confer no evidence rights now, and must
 * not be used to derive evidence access later.
 */
export function canClaimInspectionRoom(ctx: RoomClaimContext): EligibilityDecision {
  if (!canDoRoomWork(ctx.participant)) {
    return {
      ok: false,
      code: "OCCUPANCY_NOT_READABLE",
      reason: "You're not an active participant in this move-in.",
    };
  }
  if (ctx.inspection.status !== "IN_PROGRESS") {
    return {
      ok: false,
      code: "INSPECTION_CLOSED",
      reason: "This move-in isn't in progress.",
    };
  }
  if (ctx.roomScope === "PRIVATE") {
    const assigned = isOccupancyAssignedToPrivateRoomAtInspection(
      ctx.occupancyId,
      ctx.propertyRoomId,
      ctx.assignments,
      ctx.inspection,
    );
    if (!assigned) {
      return {
        ok: false,
        code: "NO_TEMPORAL_OVERLAP",
        reason: "Only the person that room belongs to can start it.",
      };
    }
  }
  return { ok: true };
}
