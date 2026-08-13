// Inspection window policy, status machine, claim rules and progress.
//
// These are the rules that decide what an inspection can become and who may
// work on it. The window bound in particular is the fix for the Prompt 0.2
// blocker, so its boundary cases are pinned here rather than assumed.

import { describe, expect, it } from "vitest";
import {
  allowedTransitions,
  acceptsRoomWork,
  canTransition,
  claimExpiryFrom,
  defaultInspectionWindow,
  evaluateClaim,
  isClaimExpired,
  isInspectionType,
  isTerminalStatus,
  timestampsForTransition,
  validateInspectionWindow,
  INSPECTION_TYPES,
  MOVE_IN_INSPECTION_MAX_WINDOW_DAYS,
  MOVE_IN_INSPECTION_WINDOW_DAYS,
  ROOM_CLAIM_TTL_MINUTES,
  type InspectionStatus,
} from "@/lib/property/inspection";
import {
  canEnterReview,
  evaluateCompleteness,
  getInspectionProgress,
  type InspectionRoomLike,
} from "@/lib/property/inspection-progress";

const DAY = 86_400_000;
const T0 = new Date("2026-09-01T10:00:00Z");

describe("inspection type", () => {
  it("supports MOVE_IN only in Phase 1", () => {
    expect([...INSPECTION_TYPES]).toEqual(["MOVE_IN"]);
    expect(isInspectionType("MOVE_IN")).toBe(true);
  });

  it("REJECTS unsupported inspection types", () => {
    for (const t of ["MOVE_OUT", "PERIODIC", "REPAIR", "move_in", "", null]) {
      expect(isInspectionType(t)).toBe(false);
    }
  });
});

describe("inspection window", () => {
  it("defaults to the documented product window", () => {
    expect(MOVE_IN_INSPECTION_WINDOW_DAYS).toBe(14);
    const w = defaultInspectionWindow(T0);
    expect(w.endsAt.getTime() - w.startsAt.getTime()).toBe(14 * DAY);
  });

  it("the default window is itself valid", () => {
    const w = defaultInspectionWindow(T0);
    expect(validateInspectionWindow(w.startsAt, w.endsAt).ok).toBe(true);
  });

  it("REJECTS an end before the start", () => {
    const out = validateInspectionWindow(T0, new Date(T0.getTime() - DAY));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("END_BEFORE_START");
  });

  it("REJECTS a zero-length window", () => {
    const out = validateInspectionWindow(T0, T0);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("END_BEFORE_START");
  });

  it("REJECTS an absurdly long window — the Prompt 0.2 blocker", () => {
    // An unbounded window is what let a much later occupant overlap an old
    // inspection. This is the ceiling that makes that unreachable.
    const out = validateInspectionWindow(T0, new Date(T0.getTime() + 365 * DAY));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("WINDOW_TOO_LONG");
  });

  it("accepts exactly the maximum and rejects one day beyond", () => {
    const max = new Date(T0.getTime() + MOVE_IN_INSPECTION_MAX_WINDOW_DAYS * DAY);
    expect(validateInspectionWindow(T0, max).ok).toBe(true);
    const over = new Date(max.getTime() + DAY);
    const out = validateInspectionWindow(T0, over);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("WINDOW_TOO_LONG");
  });

  it("REJECTS invalid dates rather than coercing", () => {
    const out = validateInspectionWindow(new Date("nope"), T0);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("INVALID_DATES");
  });

  it("there is no way to express an unbounded window", () => {
    // Both ends are required by the type, and Infinity is not a valid Date.
    const out = validateInspectionWindow(T0, new Date(Infinity));
    expect(out.ok).toBe(false);
  });
});

describe("status machine", () => {
  it("walks the happy path", () => {
    expect(canTransition("DRAFT", "READY")).toBe(true);
    expect(canTransition("READY", "IN_PROGRESS")).toBe(true);
    expect(canTransition("IN_PROGRESS", "REVIEW")).toBe(true);
    expect(canTransition("REVIEW", "COMPLETED")).toBe(true);
  });

  it("allows cancelling from any pre-terminal state", () => {
    for (const s of ["DRAFT", "READY", "IN_PROGRESS"] as InspectionStatus[]) {
      expect(canTransition(s, "CANCELLED")).toBe(true);
    }
  });

  it("REFUSES to reopen a COMPLETED inspection", () => {
    expect(canTransition("COMPLETED", "IN_PROGRESS")).toBe(false);
    expect(canTransition("COMPLETED", "REVIEW")).toBe(false);
    expect(canTransition("COMPLETED", "CANCELLED")).toBe(false);
    expect(allowedTransitions("COMPLETED")).toEqual([]);
  });

  it("REFUSES to revive a CANCELLED inspection", () => {
    for (const s of ["DRAFT", "READY", "IN_PROGRESS", "REVIEW", "COMPLETED"] as InspectionStatus[]) {
      expect(canTransition("CANCELLED", s)).toBe(false);
    }
  });

  it("REFUSES a skip straight from DRAFT to COMPLETED", () => {
    expect(canTransition("DRAFT", "COMPLETED")).toBe(false);
    expect(canTransition("DRAFT", "IN_PROGRESS")).toBe(false);
  });

  it("allows REVIEW back to IN_PROGRESS when more work is needed", () => {
    expect(canTransition("REVIEW", "IN_PROGRESS")).toBe(true);
  });

  it("marks the terminal states", () => {
    expect(isTerminalStatus("COMPLETED")).toBe(true);
    expect(isTerminalStatus("CANCELLED")).toBe(true);
    expect(isTerminalStatus("IN_PROGRESS")).toBe(false);
  });

  it("only IN_PROGRESS accepts room work", () => {
    expect(acceptsRoomWork("IN_PROGRESS")).toBe(true);
    for (const s of ["DRAFT", "READY", "REVIEW", "COMPLETED", "CANCELLED"] as InspectionStatus[]) {
      expect(acceptsRoomWork(s)).toBe(false);
    }
  });

  it("derives the timestamps a transition must set", () => {
    expect(timestampsForTransition("IN_PROGRESS", T0)).toHaveProperty("started_at");
    expect(timestampsForTransition("COMPLETED", T0)).toHaveProperty("completed_at");
    expect(timestampsForTransition("CANCELLED", T0)).toHaveProperty("cancelled_at");
    expect(timestampsForTransition("READY", T0)).toEqual({});
  });
});

describe("room claims", () => {
  const shared = { roomStatus: "NOT_STARTED" as const, isPrivate: false, isAssignedOccupantIfPrivate: false };

  it("a free shared room can be claimed", () => {
    const d = evaluateClaim({ assignedParticipantId: null, claimExpiresAt: null }, "p1", T0, shared);
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.reason).toBe("FREE");
  });

  it("the holder can re-claim their own room", () => {
    const d = evaluateClaim(
      { assignedParticipantId: "p1", claimExpiresAt: new Date(T0.getTime() + 60_000).toISOString() },
      "p1", T0, shared,
    );
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.reason).toBe("ALREADY_YOURS");
  });

  it("REFUSES to silently steal a live claim", () => {
    const d = evaluateClaim(
      { assignedParticipantId: "p1", claimExpiresAt: new Date(T0.getTime() + 60_000).toISOString() },
      "p2", T0, shared,
    );
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.code).toBe("HELD_BY_OTHER");
  });

  it("allows reclaim once a claim has EXPIRED — a crashed browser frees the room", () => {
    const d = evaluateClaim(
      { assignedParticipantId: "p1", claimExpiresAt: new Date(T0.getTime() - 1000).toISOString() },
      "p2", T0, shared,
    );
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.reason).toBe("EXPIRED");
  });

  it("REFUSES a private room to a non-assigned occupant", () => {
    const d = evaluateClaim({ assignedParticipantId: null, claimExpiresAt: null }, "p2", T0, {
      roomStatus: "NOT_STARTED", isPrivate: true, isAssignedOccupantIfPrivate: false,
    });
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.code).toBe("NOT_ASSIGNED_OCCUPANT");
  });

  it("allows a private room to its assigned occupant", () => {
    const d = evaluateClaim({ assignedParticipantId: null, claimExpiresAt: null }, "p1", T0, {
      roomStatus: "NOT_STARTED", isPrivate: true, isAssignedOccupantIfPrivate: true,
    });
    expect(d.ok).toBe(true);
  });

  it("REFUSES a finished room", () => {
    for (const roomStatus of ["COMPLETE", "SKIPPED"] as const) {
      const d = evaluateClaim({ assignedParticipantId: null, claimExpiresAt: null }, "p1", T0, {
        roomStatus, isPrivate: false, isAssignedOccupantIfPrivate: false,
      });
      expect(d.ok).toBe(false);
      if (!d.ok) expect(d.code).toBe("ROOM_CLOSED");
    }
  });

  it("treats a null expiry as expired — a claim is never immortal", () => {
    expect(isClaimExpired(null, T0)).toBe(true);
    expect(isClaimExpired("not-a-date", T0)).toBe(true);
  });

  it("computes expiry from the documented TTL", () => {
    expect(ROOM_CLAIM_TTL_MINUTES).toBe(15);
    expect(claimExpiryFrom(T0).getTime() - T0.getTime()).toBe(15 * 60_000);
  });
});

describe("progress and completeness", () => {
  const room = (
    id: string,
    status: InspectionRoomLike["status"],
    roomScope: "SHARED" | "PRIVATE" = "SHARED",
    skipAcceptedAt: string | null = null,
  ): InspectionRoomLike => ({ id, status, roomScope, skipAcceptedAt });

  it("counts every status", () => {
    const p = getInspectionProgress([
      room("1", "NOT_STARTED"), room("2", "IN_PROGRESS"),
      room("3", "NEEDS_REVIEW"), room("4", "COMPLETE"), room("5", "SKIPPED"),
    ]);
    expect(p).toMatchObject({
      total: 5, notStarted: 1, inProgress: 1, needsReview: 1, complete: 1, skipped: 1,
    });
  });

  it("percentage counts only COMPLETE", () => {
    expect(getInspectionProgress([room("1", "COMPLETE"), room("2", "NOT_STARTED")]).percentComplete).toBe(50);
    // A skip is the opposite of coverage and must never read as progress.
    expect(getInspectionProgress([room("1", "COMPLETE"), room("2", "SKIPPED")]).percentComplete).toBe(50);
  });

  it("counts PRIVATE rooms exactly like SHARED ones", () => {
    const a = getInspectionProgress([room("1", "COMPLETE", "PRIVATE"), room("2", "NOT_STARTED", "PRIVATE")]);
    const b = getInspectionProgress([room("1", "COMPLETE", "SHARED"), room("2", "NOT_STARTED", "SHARED")]);
    expect(a.percentComplete).toBe(b.percentComplete);
  });

  it("an empty inspection is 0%, not 100%", () => {
    expect(getInspectionProgress([]).percentComplete).toBe(0);
    expect(evaluateCompleteness([]).roomWorkflowComplete).toBe(false);
  });

  it("all rooms COMPLETE finishes the room workflow", () => {
    const c = evaluateCompleteness([room("1", "COMPLETE"), room("2", "COMPLETE")]);
    expect(c.roomWorkflowComplete).toBe(true);
    expect(c.blockers).toEqual([]);
  });

  it("an UNACCEPTED skip BLOCKS completion", () => {
    const c = evaluateCompleteness([room("1", "COMPLETE"), room("2", "SKIPPED")]);
    expect(c.roomWorkflowComplete).toBe(false);
    expect(c.blockers[0]).toMatchObject({ code: "SKIP_AWAITING_REVIEW" });
  });

  it("an ACCEPTED skip UNBLOCKS completion", () => {
    const c = evaluateCompleteness([
      room("1", "COMPLETE"), room("2", "SKIPPED", "SHARED", "2026-09-05T00:00:00Z"),
    ]);
    expect(c.roomWorkflowComplete).toBe(true);
  });

  it("never claims evidence completeness — there is no evidence yet", () => {
    const c = evaluateCompleteness([room("1", "COMPLETE")]);
    expect(c.evidenceComplete).toBe(false);
    // The two ideas stay separate so capture can extend this without a rewrite.
    expect(c.roomWorkflowComplete).toBe(true);
  });

  it("canEnterReview mirrors the room workflow", () => {
    expect(canEnterReview([room("1", "COMPLETE")])).toBe(true);
    expect(canEnterReview([room("1", "IN_PROGRESS")])).toBe(false);
  });

  it("tracks skips awaiting review separately", () => {
    const p = getInspectionProgress([
      room("1", "SKIPPED"), room("2", "SKIPPED", "SHARED", "2026-09-05T00:00:00Z"),
    ]);
    expect(p.skipped).toBe(2);
    expect(p.skippedAwaitingReview).toBe(1);
  });
});
