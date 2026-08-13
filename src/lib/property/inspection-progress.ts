// Inspection progress and completeness.
//
// Pure module: no I/O, no AI, no media. Deterministic arithmetic over room rows.
//
// ── THE CAREFUL BIT ────────────────────────────────────────────────────────
// There is no media, no evidence and no findings yet, so this milestone MUST NOT
// claim an inspection is "complete" in any sense a renter would understand. What
// it can honestly say is that the ROOM WORKFLOW is finished — every room has been
// dealt with, one way or another.
//
// Hence `InspectionCompleteness` is a RECORD, not a boolean: it reports
// `roomWorkflowComplete` today and leaves room for `evidenceComplete` when
// capture lands, without any caller having to change shape or any stored value
// having to be reinterpreted. Collapsing this to one boolean now is the corner
// that would be expensive to get out of later.

import type { InspectionRoomStatus } from "./inspection";

export interface InspectionRoomLike {
  id: string;
  status: InspectionRoomStatus;
  roomScope: "SHARED" | "PRIVATE";
  /** A skip only counts as resolved once a LEAD has accepted it. */
  skipAcceptedAt: string | null;
}

export interface InspectionProgress {
  total: number;
  notStarted: number;
  inProgress: number;
  needsReview: number;
  complete: number;
  skipped: number;
  /** Skipped rooms still awaiting LEAD acceptance. */
  skippedAwaitingReview: number;
  /** 0–100, integer. */
  percentComplete: number;
}

/**
 * Room counts and a percentage.
 *
 * Deliberate choices:
 *   - PRIVATE rooms count exactly like SHARED ones. This is the progress of the
 *     PROPERTY's inspection; a bedroom is as much a room as the kitchen, and
 *     weighting them differently would leak how the household is composed.
 *   - The percentage does not depend on participant count. Three people scanning
 *     is not more progress than one person scanning.
 *   - Only COMPLETE counts toward the percentage. A SKIPPED room is tracked, and
 *     visible, but never presented as coverage — it is the opposite of coverage.
 */
export function getInspectionProgress(
  rooms: readonly InspectionRoomLike[],
): InspectionProgress {
  const total = rooms.length;
  const count = (s: InspectionRoomStatus) =>
    rooms.filter((r) => r.status === s).length;

  const complete = count("COMPLETE");
  const skipped = count("SKIPPED");
  const skippedAwaitingReview = rooms.filter(
    (r) => r.status === "SKIPPED" && r.skipAcceptedAt === null,
  ).length;

  return {
    total,
    notStarted: count("NOT_STARTED"),
    inProgress: count("IN_PROGRESS"),
    needsReview: count("NEEDS_REVIEW"),
    complete,
    skipped,
    skippedAwaitingReview,
    percentComplete: total === 0 ? 0 : Math.round((complete / total) * 100),
  };
}

export interface InspectionCompleteness {
  /** Every room has been dealt with: COMPLETE, or SKIPPED and accepted. */
  roomWorkflowComplete: boolean;
  /**
   * Placeholder for the capture milestone. Always false here — there is no
   * evidence to be complete about yet, and reporting `true` would be a lie the
   * UI could repeat.
   */
  evidenceComplete: false;
  /** Rooms still blocking the room workflow, with the reason. */
  blockers: InspectionBlocker[];
}

export interface InspectionBlocker {
  roomId: string;
  code: "NOT_STARTED" | "IN_PROGRESS" | "NEEDS_REVIEW" | "SKIP_AWAITING_REVIEW";
}

/**
 * InspectionCompletenessService, Phase 1 form. Deterministic, no AI, no media.
 *
 * A room is RESOLVED when it is COMPLETE, or SKIPPED **and** a LEAD has accepted
 * the skip. That second clause is the rule chosen for skipped rooms: skipping is
 * allowed, but it cannot quietly finish an inspection — somebody with authority
 * has to look at it and say yes. Otherwise "we skipped the bathroom" and "we
 * documented the bathroom" would end in the same place.
 */
export function evaluateCompleteness(
  rooms: readonly InspectionRoomLike[],
): InspectionCompleteness {
  const blockers: InspectionBlocker[] = [];

  for (const room of rooms) {
    switch (room.status) {
      case "COMPLETE":
        break;
      case "SKIPPED":
        if (room.skipAcceptedAt === null) {
          blockers.push({ roomId: room.id, code: "SKIP_AWAITING_REVIEW" });
        }
        break;
      case "NOT_STARTED":
      case "IN_PROGRESS":
      case "NEEDS_REVIEW":
        blockers.push({ roomId: room.id, code: room.status });
        break;
    }
  }

  return {
    // An inspection with zero rooms is not "complete" — it is unconfigured.
    roomWorkflowComplete: rooms.length > 0 && blockers.length === 0,
    evidenceComplete: false,
    blockers,
  };
}

/** May the inspection move to REVIEW? Room workflow finished is the bar. */
export function canEnterReview(rooms: readonly InspectionRoomLike[]): boolean {
  return evaluateCompleteness(rooms).roomWorkflowComplete;
}
