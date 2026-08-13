// The Move-In supervisor: priority rules, room AI state, renter copy.
//
// Pure logic, so every one of these is a statement about what the product will
// tell a renter to do — not about how a model performs.

import { describe, expect, it } from "vitest";
import {
  AI_CATEGORY_RENTER_LABEL,
  ROOM_AI_STATE_LABEL,
  analysisCanRetry,
  deriveRoomAiState,
  hasNewEvidenceSinceAnalysis,
  nextRoomAfter,
  renterErrorCopy,
  shouldOfferAnalysis,
  sourceLabel,
  superviseMoveIn,
  type RoomFacts,
  AI_ELIGIBLE_ROOM_STATUSES,
  isAiEligibleRoomStatus,
} from "@/lib/property/move-in-supervisor";
import { AI_CATEGORIES } from "@/lib/property/ai/taxonomy";

// NEEDS_REVIEW, not IN_PROGRESS. The default used to be IN_PROGRESS, which is
// how the divergence hid: these tests asserted the UI would offer "Analyse this
// room" in a state the SERVER refuses with ROOM_NOT_READY. Both sides now ask
// `isAiEligibleRoomStatus`, and the fixture describes a room where the answer
// is actually yes.
const room = (over: Partial<RoomFacts> = {}): RoomFacts => ({
  inspectionRoomId: "r1", displayName: "Kitchen", scope: "SHARED", status: "NEEDS_REVIEW",
  viewerMayAct: true, photoCount: 3, videoCount: 0,
  eligiblePhotoCount: 3, eligibleVideoCount: 0,
  run: null, pendingObservations: 0, limitedEvidenceObservations: 0, acceptedFindings: 0,
  ...over,
});

const run = (over: Partial<NonNullable<RoomFacts["run"]>> = {}): RoomFacts["run"] => ({
  status: "SUCCEEDED", errorCode: null, outcomeUnknown: false, inputsStale: false, ...over,
});

// ── retry policy ───────────────────────────────────────────────────────────

describe("analysisCanRetry", () => {
  it.each(["PROVIDER_TIMEOUT", "PROVIDER_RATE_LIMIT", "PROVIDER_UNAVAILABLE"])(
    "allows retry after %s", (code) => {
      expect(analysisCanRetry(run({ status: "FAILED", errorCode: code }))).toBe(true);
    });

  it("REFUSES retry when the provider outcome is unknown — spend may already have happened", () => {
    expect(analysisCanRetry(run({
      status: "FAILED", errorCode: "PROVIDER_TIMEOUT", outcomeUnknown: true,
    }))).toBe(false);
  });

  it.each(["OUTPUT_INVALID", "SAFETY_REJECTED", "CONTRACT_MISMATCH", "PROVIDER_AUTH"])(
    "refuses retry after deterministic %s", (code) => {
      expect(analysisCanRetry(run({ status: "FAILED", errorCode: code }))).toBe(false);
    });

  it("refuses retry for a run that did not fail", () => {
    expect(analysisCanRetry(run({ status: "SUCCEEDED" }))).toBe(false);
    expect(analysisCanRetry(null)).toBe(false);
  });
});

// ── when to offer a paid call ──────────────────────────────────────────────

describe("shouldOfferAnalysis", () => {
  it("offers when eligible evidence exists and AI is on", () => {
    expect(shouldOfferAnalysis(room(), true)).toBe(true);
  });

  it("never offers when AI is off", () => {
    expect(shouldOfferAnalysis(room(), false)).toBe(false);
  });

  it("never offers to a viewer who may not act on the room", () => {
    expect(shouldOfferAnalysis(room({ viewerMayAct: false }), true)).toBe(false);
  });

  it("does not offer with photos that have no READY analysis derivative", () => {
    expect(shouldOfferAnalysis(room({ photoCount: 4, eligiblePhotoCount: 0 }), true)).toBe(false);
  });

  it("offers for a video-only room", () => {
    expect(shouldOfferAnalysis(
      room({ photoCount: 0, eligiblePhotoCount: 0, videoCount: 1, eligibleVideoCount: 1 }),
      true)).toBe(true);
  });

  it("does not offer while a run is in flight — no double spend on a double tap", () => {
    expect(shouldOfferAnalysis(room({ run: run({ status: "QUEUED" }) }), true)).toBe(false);
    expect(shouldOfferAnalysis(room({ run: run({ status: "RUNNING" }) }), true)).toBe(false);
  });

  it("does not re-offer when the same evidence was already reviewed (cooldown)", () => {
    expect(shouldOfferAnalysis(room({ run: run({ inputsStale: false }) }), true)).toBe(false);
  });

  it("DOES offer again once the evidence has changed", () => {
    expect(shouldOfferAnalysis(room({ run: run({ inputsStale: true }) }), true)).toBe(true);
    expect(hasNewEvidenceSinceAnalysis(room({ run: run({ inputsStale: true }) }))).toBe(true);
  });

  it("does not offer for a room that is not being documented", () => {
    expect(shouldOfferAnalysis(room({ status: "NOT_STARTED" }), true)).toBe(false);
    expect(shouldOfferAnalysis(room({ status: "COMPLETE" }), true)).toBe(false);
  });
});

// ── room state ─────────────────────────────────────────────────────────────

describe("deriveRoomAiState", () => {
  it("collapses to NOT_READY when AI is off — flags are not the renter's problem", () => {
    expect(deriveRoomAiState(room({ pendingObservations: 3 }), false)).toBe("NOT_READY");
  });

  it.each([
    ["QUEUED", "ANALYSIS_QUEUED"],
    ["RUNNING", "ANALYSING"],
  ] as const)("maps a %s run to %s", (status, expected) => {
    expect(deriveRoomAiState(room({ run: run({ status }) }), true)).toBe(expected);
  });

  it("an in-flight run outranks pending review", () => {
    expect(deriveRoomAiState(
      room({ run: run({ status: "RUNNING" }), pendingObservations: 2 }), true)).toBe("ANALYSING");
  });

  it("separates plain review from weak evidence", () => {
    expect(deriveRoomAiState(room({ pendingObservations: 2 }), true)).toBe("REVIEW_READY");
    expect(deriveRoomAiState(
      room({ pendingObservations: 2, limitedEvidenceObservations: 1 }), true)).toBe("ACTION_NEEDED");
  });

  it("is COMPLETE only when a successful run's inputs still match", () => {
    expect(deriveRoomAiState(room({ run: run() }), true)).toBe("COMPLETE");
    expect(deriveRoomAiState(room({ run: run({ inputsStale: true }) }), true))
      .toBe("READY_FOR_ANALYSIS");
  });

  it("distinguishes retryable from non-retryable failure", () => {
    expect(deriveRoomAiState(
      room({ run: run({ status: "FAILED", errorCode: "PROVIDER_TIMEOUT" }) }), true))
      .toBe("FAILED_RETRYABLE");
    expect(deriveRoomAiState(
      room({ run: run({ status: "FAILED", errorCode: "OUTPUT_INVALID" }) }), true))
      .toBe("FAILED_NONRETRYABLE");
    expect(deriveRoomAiState(
      room({ run: run({ status: "FAILED", errorCode: "PROVIDER_TIMEOUT", outcomeUnknown: true }) }), true))
      .toBe("FAILED_NONRETRYABLE");
  });

  it("is NOT_READY with no eligible evidence", () => {
    expect(deriveRoomAiState(room({ photoCount: 0, eligiblePhotoCount: 0 }), true)).toBe("NOT_READY");
  });

  it("every state has renter-facing copy", () => {
    for (const label of Object.values(ROOM_AI_STATE_LABEL)) expect(label.length).toBeGreaterThan(0);
  });
});

// ── priority ───────────────────────────────────────────────────────────────

describe("next best action priority", () => {
  const supervise = (rooms: RoomFacts[], aiEnabled = true) =>
    superviseMoveIn({ rooms, aiEnabled }).nextAction;

  it("puts pending review first — the renter asked for it and it is ready", () => {
    const a = supervise([
      room({ inspectionRoomId: "r1", displayName: "Bathroom", status: "NOT_STARTED",
        photoCount: 0, eligiblePhotoCount: 0 }),
      room({ inspectionRoomId: "r2", displayName: "Kitchen", pendingObservations: 2 }),
    ]);
    expect(a.type).toBe("REVIEW_AI_OBSERVATION");
    expect(a.message).toContain("2 suggestions");
    expect(a.message).toContain("kitchen");
  });

  it("puts weak evidence above an un-analysed room", () => {
    const a = supervise([
      room({ inspectionRoomId: "r1", displayName: "Hallway" }),
      room({ inspectionRoomId: "r2", displayName: "Bedroom",
        pendingObservations: 1, limitedEvidenceObservations: 1 }),
    ]);
    expect(a.type).toBe("ADD_CLEARER_EVIDENCE");
    expect(a.roomName).toBe("Bedroom");
  });

  it("offers analysis before nagging about an unstarted room", () => {
    const a = supervise([
      room({ inspectionRoomId: "r1", displayName: "Loft", status: "NOT_STARTED",
        photoCount: 0, eligiblePhotoCount: 0 }),
      room({ inspectionRoomId: "r2", displayName: "Kitchen" }),
    ]);
    expect(a.type).toBe("ANALYSE_ROOM");
  });

  it("falls through to documenting when AI is off", () => {
    // An IN_PROGRESS room is stated explicitly now that the fixture default is
    // NEEDS_REVIEW: "carry on capturing" is only the right next step while
    // there is capturing left to do. With AI off, the point stands either way —
    // it must never be ANALYSE_ROOM.
    const inProgress = room({ displayName: "Kitchen", status: "IN_PROGRESS" });
    expect(supervise([inProgress], false).type).toBe("CONTINUE_ROOM");
    expect(supervise([room({ displayName: "Kitchen" })], false).type).not.toBe("ANALYSE_ROOM");
  });

  it("suggests starting a room when nothing else is pending", () => {
    const a = supervise([room({ status: "NOT_STARTED", photoCount: 0, eligiblePhotoCount: 0 })]);
    expect(a.type).toBe("START_ROOM");
  });

  it("ends at inspection review when every room is done", () => {
    const a = supervise([room({ status: "COMPLETE", run: run() })]);
    expect(a.type).toBe("REVIEW_INSPECTION");
  });

  it("ignores rooms the viewer may not act on", () => {
    const a = supervise([
      room({ inspectionRoomId: "r1", displayName: "Their bedroom", scope: "PRIVATE",
        viewerMayAct: false, pendingObservations: 5 }),
      room({ inspectionRoomId: "r2", displayName: "Kitchen" }),
    ]);
    expect(a.type).toBe("ANALYSE_ROOM");
    expect(a.roomName).toBe("Kitchen");
  });

  it("never emits an action type outside the controlled vocabulary", () => {
    const allowed = new Set(["START_ROOM", "CONTINUE_ROOM", "ANALYSE_ROOM",
      "REVIEW_AI_OBSERVATION", "ADD_CLEARER_EVIDENCE", "REVIEW_INSPECTION", "COMPLETE"]);
    for (const rooms of [[room()], [room({ status: "NOT_STARTED" })], [], [room({ status: "COMPLETE" })]]) {
      expect(allowed).toContain(superviseMoveIn({ rooms, aiEnabled: true }).nextAction.type);
    }
  });
});

// ── attention queue and summary ────────────────────────────────────────────

describe("attention queue and summary", () => {
  it("splits plain review from weak evidence in the same room", () => {
    const out = superviseMoveIn({ aiEnabled: true, rooms: [
      room({ pendingObservations: 3, limitedEvidenceObservations: 1 }),
    ] });
    const types = out.attentionItems.map((i) => i.type);
    expect(types).toContain("REVIEW_AI_OBSERVATION");
    expect(types).toContain("ADD_CLEARER_EVIDENCE");
    expect(out.attentionItems.find((i) => i.type === "REVIEW_AI_OBSERVATION")!.count).toBe(2);
  });

  it("excludes other people's private rooms from the queue", () => {
    const out = superviseMoveIn({ aiEnabled: true, rooms: [
      room({ scope: "PRIVATE", viewerMayAct: false, pendingObservations: 4 }),
    ] });
    expect(out.attentionItems).toHaveLength(0);
    // …but the summary's whole-property counts still see the room exists.
    expect(out.summary.totalRooms).toBe(1);
    expect(out.summary.observationsAwaitingReview).toBe(0);
  });

  it("counts the property summary deterministically", () => {
    const out = superviseMoveIn({ aiEnabled: true, rooms: [
      room({ inspectionRoomId: "r1", run: run(), acceptedFindings: 2 }),
      room({ inspectionRoomId: "r2", pendingObservations: 1, limitedEvidenceObservations: 1 }),
      room({ inspectionRoomId: "r3", status: "NOT_STARTED", photoCount: 0, videoCount: 0,
        eligiblePhotoCount: 0 }),
    ] });
    expect(out.summary).toEqual({
      totalRooms: 3, roomsDocumented: 2, roomsAiReviewed: 1,
      observationsAwaitingReview: 1, acceptedFindings: 2,
      roomsWithLimitedEvidence: 1, roomsNotStarted: 1,
    });
  });

  it("gives every room a derived state", () => {
    const out = superviseMoveIn({ aiEnabled: true, rooms: [
      room({ inspectionRoomId: "r1" }), room({ inspectionRoomId: "r2" }),
    ] });
    expect(out.roomStates.size).toBe(2);
  });
});

// ── room-to-room ───────────────────────────────────────────────────────────

describe("nextRoomAfter", () => {
  const rooms = [
    room({ inspectionRoomId: "r1", displayName: "Kitchen" }),
    room({ inspectionRoomId: "r2", displayName: "Bathroom" }),
    room({ inspectionRoomId: "r3", displayName: "Bedroom", viewerMayAct: false }),
    room({ inspectionRoomId: "r4", displayName: "Hallway" }),
  ];

  it("follows inspection order", () => {
    expect(nextRoomAfter(rooms, "r1")?.displayName).toBe("Bathroom");
  });

  it("skips rooms the viewer may not act on", () => {
    expect(nextRoomAfter(rooms, "r2")?.displayName).toBe("Hallway");
  });

  it("returns null at the end and for an unknown room", () => {
    expect(nextRoomAfter(rooms, "r4")).toBeNull();
    expect(nextRoomAfter(rooms, "nope")).toBeNull();
  });
});

// ── renter-facing language ─────────────────────────────────────────────────

describe("renter-facing copy", () => {
  it("labels every taxonomy category, cautiously", () => {
    for (const c of AI_CATEGORIES) {
      const label = AI_CATEGORY_RENTER_LABEL[c];
      expect(label, c).toBeTruthy();
      // No renter-facing label may assert a diagnosis or a cause.
      expect(label.toLowerCase()).not.toMatch(/\bis mould\b|toxic|dangerous|unsafe|hazard|landlord|illegal|breach/);
    }
  });

  it("hedges the mould and damp categories rather than naming them outright", () => {
    expect(AI_CATEGORY_RENTER_LABEL.MOULD_LIKE_MARKING).toContain("Possible");
    expect(AI_CATEGORY_RENTER_LABEL.MOISTURE_OR_DAMP_LIKE_MARKING).toContain("Possible");
  });

  it("shows friendly source labels, never internal refs", () => {
    expect(sourceLabel(0, "PHOTO")).toBe("Photo 1");
    expect(sourceLabel(5, "VIDEO")).toBe("Walkthrough");
    expect(sourceLabel(0, "PHOTO")).not.toContain("m1");
  });

  it("never names the provider and always reassures about evidence", () => {
    const codes = [null, "PROVIDER_RATE_LIMIT", "PROVIDER_TIMEOUT", "OUTPUT_INVALID",
      "SAFETY_REJECTED", "PROVIDER_AUTH", "NO_ELIGIBLE_MEDIA"];
    for (const code of codes) {
      const copy = renterErrorCopy(code, false);
      expect(copy.toLowerCase(), String(code)).not.toMatch(/gemini|vertex|google|token|quota|api/);
      expect(copy.toLowerCase(), String(code)).not.toMatch(/inspection failed|evidence lost/);
    }
  });

  it("tells the truth about an unknown outcome without offering a blind retry", () => {
    const copy = renterErrorCopy("PROVIDER_TIMEOUT", true);
    expect(copy).toContain("couldn't confirm");
    expect(copy).toContain("evidence is safe");
    expect(copy.toLowerCase()).not.toContain("try again");
  });
});

// ── the UI must not offer what the server refuses ──────────────────────────

describe("analysis eligibility is ONE rule, not two", () => {
  // The defect: `shouldOfferAnalysis` allowed IN_PROGRESS or NEEDS_REVIEW while
  // `requestRoomAnalysisCore` kept its own list of NEEDS_REVIEW only. A renter
  // with an IN_PROGRESS room saw an enabled "Analyse this room" and got
  // ROOM_NOT_READY on click — a dead control, which reads as a broken product
  // rather than as a wrong moment.
  //
  // The server now imports `isAiEligibleRoomStatus` from this module, so the
  // two cannot drift again. These tests pin the rule itself.

  const ALL_ROOM_STATUSES = [
    "NOT_STARTED", "IN_PROGRESS", "NEEDS_REVIEW", "COMPLETE", "SKIPPED",
  ];

  it("admits exactly the states the server accepts", () => {
    expect([...AI_ELIGIBLE_ROOM_STATUSES]).toEqual(["NEEDS_REVIEW"]);
  });

  it("never offers analysis in a state outside that list", () => {
    for (const status of ALL_ROOM_STATUSES) {
      const offered = shouldOfferAnalysis(room({ status }), true);
      // The implication that matters: offered => the server would accept it.
      if (offered) expect(isAiEligibleRoomStatus(status), status).toBe(true);
    }
  });

  it("does offer in NEEDS_REVIEW, so the rule is not vacuously satisfied", () => {
    expect(shouldOfferAnalysis(room({ status: "NEEDS_REVIEW" }), true)).toBe(true);
  });

  it("refuses IN_PROGRESS specifically — the state that used to diverge", () => {
    expect(isAiEligibleRoomStatus("IN_PROGRESS")).toBe(false);
    expect(shouldOfferAnalysis(room({ status: "IN_PROGRESS" }), true)).toBe(false);
  });

  it("treats an unknown status as ineligible rather than as permission", () => {
    expect(isAiEligibleRoomStatus("SOMETHING_NEW")).toBe(false);
    expect(shouldOfferAnalysis(room({ status: "SOMETHING_NEW" }), true)).toBe(false);
  });
});
