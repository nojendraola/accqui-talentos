// The Move-In supervisor. Deterministic, pure, and NOT an agent.
//
// ── WHY THIS IS NOT AN LLM ─────────────────────────────────────────────────
// "What should the renter do next" looks like a question for a model and is
// exactly the wrong place for one. The answer has to be the same on every
// render, has to be explainable when someone asks why the app told them to go
// to the bathroom, and must never cost money or fail. It is a priority
// ordering over facts we already hold — so it is a pure function with tests,
// and the agentic feel comes from the system noticing things, not from a model
// being asked to improvise.
//
// No side effects, no I/O, no clock reads beyond an injected `now`.

import type { AiCategory } from "./ai/taxonomy";

/** Room-level AI state, DERIVED — never a persisted enum. */
export type RoomAiState =
  | "NOT_READY"
  | "READY_FOR_ANALYSIS"
  | "ANALYSIS_QUEUED"
  | "ANALYSING"
  | "REVIEW_READY"
  | "ACTION_NEEDED"
  | "COMPLETE"
  | "FAILED_RETRYABLE"
  | "FAILED_NONRETRYABLE";

/**
 * The controlled action vocabulary. Closed on purpose: a free-form string here
 * would let a future caller invent an instruction the UI has no design for.
 */
export type NextActionType =
  | "START_ROOM"
  | "CONTINUE_ROOM"
  | "ANALYSE_ROOM"
  | "REVIEW_AI_OBSERVATION"
  | "ADD_CLEARER_EVIDENCE"
  | "REVIEW_INSPECTION"
  | "COMPLETE";

export interface RoomFacts {
  inspectionRoomId: string;
  displayName: string;
  scope: "SHARED" | "PRIVATE";
  /** Room workflow status from `inspection_rooms`. */
  status: string;
  /** Is the viewer allowed to act on this room at all? */
  viewerMayAct: boolean;
  photoCount: number;
  videoCount: number;
  /** Photos whose PHOTO_ANALYSIS derivative is READY. Only these can be sent. */
  eligiblePhotoCount: number;
  eligibleVideoCount: number;
  run: {
    status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
    errorCode: string | null;
    /** True when the provider outcome is genuinely unknown. */
    outcomeUnknown: boolean;
    /** Whether the evidence has changed since this run's inputs were frozen. */
    inputsStale: boolean;
  } | null;
  pendingObservations: number;
  limitedEvidenceObservations: number;
  acceptedFindings: number;
}

export interface InspectionFacts {
  rooms: readonly RoomFacts[];
  aiEnabled: boolean;
}

/**
 * Which run failures a renter may retry.
 *
 * An UNKNOWN outcome is deliberately NOT retryable from the UI. The model may
 * already have run and been billed; offering a bright "Try again" button would
 * turn an ambiguity into duplicate spend on every impatient tap.
 */
export function analysisCanRetry(run: RoomFacts["run"]): boolean {
  if (!run || run.status !== "FAILED") return false;
  if (run.outcomeUnknown) return false;
  return run.errorCode !== null && RETRYABLE_ERRORS.has(run.errorCode);
}

const RETRYABLE_ERRORS = new Set([
  "PROVIDER_TIMEOUT", "PROVIDER_RATE_LIMIT", "PROVIDER_UNAVAILABLE",
]);

/**
 * Room states in which a renter may ask for a review. THE ONE LIST.
 *
 * NEEDS_REVIEW only. That state means "capture is done and I'm looking at it",
 * which is exactly when a second pair of eyes is useful. IN_PROGRESS is
 * excluded because media is still arriving and the run would be outdated before
 * it finished; COMPLETE and SKIPPED are decisions already made, and the status
 * machine already allows re-opening a room if someone changes their mind.
 *
 * ── WHY IT LIVES HERE ──────────────────────────────────────────────────────
 * `ai-service.ts` kept its own copy and this helper kept another, and they
 * disagreed: the UI offered "Analyse this room" on an IN_PROGRESS room and the
 * server answered ROOM_NOT_READY. A dead control is worse than an absent one,
 * because the renter concludes the product is broken rather than that the
 * moment is wrong. This module is pure, so both sides can import it.
 */
export const AI_ELIGIBLE_ROOM_STATUSES = ["NEEDS_REVIEW"] as const;

export function isAiEligibleRoomStatus(status: string): boolean {
  return (AI_ELIGIBLE_ROOM_STATUSES as readonly string[]).includes(status);
}

/** Enough eligible evidence exists to be worth a paid call. */
export function shouldOfferAnalysis(room: RoomFacts, aiEnabled: boolean): boolean {
  if (!aiEnabled || !room.viewerMayAct) return false;
  if (!isAiEligibleRoomStatus(room.status)) return false;
  if (room.eligiblePhotoCount === 0 && room.eligibleVideoCount === 0) return false;
  // A run in flight, or one whose inputs still match, must not be re-bought.
  if (room.run && (room.run.status === "QUEUED" || room.run.status === "RUNNING")) return false;
  if (room.run?.status === "SUCCEEDED" && !room.run.inputsStale) return false;
  return true;
}

/** New evidence since the analysis means a NEW logical run, never a mutation. */
export function hasNewEvidenceSinceAnalysis(room: RoomFacts): boolean {
  return room.run?.status === "SUCCEEDED" && room.run.inputsStale;
}

/**
 * Derive the renter-facing AI state for one room.
 *
 * Order matters: an in-flight run outranks pending review, because telling
 * someone to review observations while the next batch is still arriving is
 * confusing. And AI being switched off collapses to NOT_READY rather than a
 * broken-looking state — the renter should not learn about our feature flags.
 */
export function deriveRoomAiState(room: RoomFacts, aiEnabled: boolean): RoomAiState {
  if (!aiEnabled) return "NOT_READY";

  if (room.run) {
    if (room.run.status === "QUEUED") return "ANALYSIS_QUEUED";
    if (room.run.status === "RUNNING") return "ANALYSING";
    if (room.run.status === "FAILED") {
      return analysisCanRetry(room.run) ? "FAILED_RETRYABLE" : "FAILED_NONRETRYABLE";
    }
  }

  if (room.pendingObservations > 0) {
    // Weak evidence is a different ask — "help me see it" rather than
    // "decide about this" — so it gets its own state and its own card.
    return room.limitedEvidenceObservations > 0 ? "ACTION_NEEDED" : "REVIEW_READY";
  }

  if (room.run?.status === "SUCCEEDED" && !room.run.inputsStale) return "COMPLETE";

  if (room.eligiblePhotoCount > 0 || room.eligibleVideoCount > 0) return "READY_FOR_ANALYSIS";
  return "NOT_READY";
}

export interface NextAction {
  type: NextActionType;
  inspectionRoomId: string | null;
  roomName: string | null;
  /** Renter-facing. Cautious, and never a claim about the property. */
  message: string;
}

export interface AttentionItem {
  type: "REVIEW_AI_OBSERVATION" | "ADD_CLEARER_EVIDENCE" | "RETRY_ANALYSIS" | "ANALYSE_ROOM";
  inspectionRoomId: string;
  roomName: string;
  count: number;
}

export interface InspectionSummary {
  totalRooms: number;
  roomsDocumented: number;
  roomsAiReviewed: number;
  observationsAwaitingReview: number;
  acceptedFindings: number;
  roomsWithLimitedEvidence: number;
  roomsNotStarted: number;
}

export interface SupervisorOutput {
  nextAction: NextAction;
  attentionItems: readonly AttentionItem[];
  roomStates: ReadonlyMap<string, RoomAiState>;
  summary: InspectionSummary;
}

/**
 * The whole supervisor. One call, four outputs, no side effects.
 *
 * Priority order is fixed and tested:
 *   1. observations waiting on the renter   — they asked for this, it is ready
 *   2. weak evidence needing a better photo — cheap for them, high value
 *   3. rooms with evidence but no review    — the offer they have not taken
 *   4. rooms still being documented
 *   5. rooms not started
 *   6. the whole inspection
 *
 * Review-before-capture is deliberate: a renter standing in a room they have
 * already photographed should be told about the thing that is ready, not sent
 * to another room.
 */
export function superviseMoveIn(facts: InspectionFacts): SupervisorOutput {
  const { rooms, aiEnabled } = facts;
  const roomStates = new Map<string, RoomAiState>();
  for (const r of rooms) roomStates.set(r.inspectionRoomId, deriveRoomAiState(r, aiEnabled));

  const mine = rooms.filter((r) => r.viewerMayAct);

  const attentionItems: AttentionItem[] = [];
  for (const r of mine) {
    const plainPending = r.pendingObservations - r.limitedEvidenceObservations;
    if (plainPending > 0) {
      attentionItems.push({ type: "REVIEW_AI_OBSERVATION", inspectionRoomId: r.inspectionRoomId,
        roomName: r.displayName, count: plainPending });
    }
    if (r.limitedEvidenceObservations > 0) {
      attentionItems.push({ type: "ADD_CLEARER_EVIDENCE", inspectionRoomId: r.inspectionRoomId,
        roomName: r.displayName, count: r.limitedEvidenceObservations });
    }
    if (analysisCanRetry(r.run)) {
      attentionItems.push({ type: "RETRY_ANALYSIS", inspectionRoomId: r.inspectionRoomId,
        roomName: r.displayName, count: 1 });
    }
    if (shouldOfferAnalysis(r, aiEnabled)) {
      attentionItems.push({ type: "ANALYSE_ROOM", inspectionRoomId: r.inspectionRoomId,
        roomName: r.displayName, count: 1 });
    }
  }

  const summary: InspectionSummary = {
    totalRooms: rooms.length,
    roomsDocumented: rooms.filter((r) => r.photoCount + r.videoCount > 0).length,
    roomsAiReviewed: rooms.filter((r) => r.run?.status === "SUCCEEDED").length,
    observationsAwaitingReview: mine.reduce((a, r) => a + r.pendingObservations, 0),
    acceptedFindings: rooms.reduce((a, r) => a + r.acceptedFindings, 0),
    roomsWithLimitedEvidence: mine.filter((r) => r.limitedEvidenceObservations > 0).length,
    roomsNotStarted: rooms.filter((r) => r.status === "NOT_STARTED").length,
  };

  return { nextAction: pickNextAction(mine, aiEnabled, summary), attentionItems, roomStates, summary };
}

function pickNextAction(
  rooms: readonly RoomFacts[],
  aiEnabled: boolean,
  summary: InspectionSummary,
): NextAction {
  const plainReview = rooms.find((r) => r.pendingObservations - r.limitedEvidenceObservations > 0);
  if (plainReview) {
    const n = plainReview.pendingObservations - plainReview.limitedEvidenceObservations;
    return {
      type: "REVIEW_AI_OBSERVATION",
      inspectionRoomId: plainReview.inspectionRoomId,
      roomName: plainReview.displayName,
      message: `Review ${n} ${n === 1 ? "suggestion" : "suggestions"} in the ${plainReview.displayName.toLowerCase()}.`,
    };
  }

  const weak = rooms.find((r) => r.limitedEvidenceObservations > 0);
  if (weak) {
    return {
      type: "ADD_CLEARER_EVIDENCE",
      inspectionRoomId: weak.inspectionRoomId,
      roomName: weak.displayName,
      message: `Add a clearer photo in the ${weak.displayName.toLowerCase()}.`,
    };
  }

  const analysable = rooms.find((r) => shouldOfferAnalysis(r, aiEnabled));
  if (analysable) {
    return {
      type: "ANALYSE_ROOM",
      inspectionRoomId: analysable.inspectionRoomId,
      roomName: analysable.displayName,
      message: `Review the ${analysable.displayName.toLowerCase()} with Accqui AI.`,
    };
  }

  const inProgress = rooms.find((r) => r.status === "IN_PROGRESS");
  if (inProgress) {
    return {
      type: "CONTINUE_ROOM",
      inspectionRoomId: inProgress.inspectionRoomId,
      roomName: inProgress.displayName,
      message: `Finish documenting the ${inProgress.displayName.toLowerCase()}.`,
    };
  }

  const notStarted = rooms.find((r) => r.status === "NOT_STARTED");
  if (notStarted) {
    return {
      type: "START_ROOM",
      inspectionRoomId: notStarted.inspectionRoomId,
      roomName: notStarted.displayName,
      message: `Start documenting the ${notStarted.displayName.toLowerCase()}.`,
    };
  }

  if (summary.roomsDocumented > 0) {
    return { type: "REVIEW_INSPECTION", inspectionRoomId: null, roomName: null,
      message: "Review your Move-In Record." };
  }
  return { type: "COMPLETE", inspectionRoomId: null, roomName: null,
    message: "Your Move-In Record is ready." };
}

/** The room to suggest after finishing one. Inspection order, never a jump. */
export function nextRoomAfter(
  rooms: readonly RoomFacts[],
  currentRoomId: string,
): RoomFacts | null {
  const i = rooms.findIndex((r) => r.inspectionRoomId === currentRoomId);
  if (i < 0) return null;
  return rooms.slice(i + 1).find((r) => r.viewerMayAct && r.status !== "COMPLETE") ?? null;
}

// ── Renter-facing presentation ─────────────────────────────────────────────

/**
 * Category labels. Cautious by construction.
 *
 * Deliberately a SEPARATE mapping from the internal codes: the taxonomy is a
 * controlled vocabulary for storage and comparison, and the renter-facing
 * string is a product decision. Rendering `MOULD_LIKE_MARKING` at somebody
 * would be both ugly and, read aloud, more certain than we mean.
 */
export const AI_CATEGORY_RENTER_LABEL: Record<AiCategory, string> = {
  MOULD_LIKE_MARKING: "Possible mould-like marking",
  MOISTURE_OR_DAMP_LIKE_MARKING: "Possible damp-like marking",
  WATER_STAIN_LIKE: "Water-stain-like marking",
  PAINT_OR_PLASTER_DAMAGE: "Paint or plaster damage",
  CRACK_OR_SURFACE_DAMAGE: "Visible surface crack",
  CEILING_DAMAGE: "Visible ceiling damage",
  FLOOR_DAMAGE: "Visible floor damage",
  WINDOW_DAMAGE: "Window condition worth noting",
  DOOR_DAMAGE: "Door condition worth noting",
  SEALANT_DAMAGE: "Sealant appears worn",
  FIXTURE_OR_APPLIANCE_CONDITION: "Fixture condition worth noting",
  OTHER_VISIBLE_CONCERN: "Something else worth noting",
};

/** `m1` is an internal handle. A renter sees "Photo 1" and "Walkthrough". */
export function sourceLabel(index: number, kind: "PHOTO" | "VIDEO"): string {
  return kind === "VIDEO" ? "Walkthrough" : `Photo ${index + 1}`;
}

export const ROOM_AI_STATE_LABEL: Record<RoomAiState, string> = {
  NOT_READY: "Not started",
  READY_FOR_ANALYSIS: "Ready for review",
  ANALYSIS_QUEUED: "Queued",
  ANALYSING: "Reviewing",
  REVIEW_READY: "Suggestions to review",
  ACTION_NEEDED: "Needs clearer evidence",
  COMPLETE: "Reviewed",
  FAILED_RETRYABLE: "Review didn't finish",
  FAILED_NONRETRYABLE: "Review unavailable",
};

/**
 * Renter-safe failure copy.
 *
 * Two rules. Never name the provider — Vertex and Gemini are implementation
 * details a renter did not sign up to learn. And never let a model failure
 * sound like an evidence failure: their photographs are already safe, and the
 * sentence that says so comes first.
 */
export function renterErrorCopy(errorCode: string | null, outcomeUnknown: boolean): string {
  if (outcomeUnknown) {
    return "We couldn't confirm whether the review finished. Your evidence is safe. " +
      "You can start a new review if you'd still like AI assistance.";
  }
  switch (errorCode) {
    case "PROVIDER_RATE_LIMIT":
      return "AI review is busy right now. Your evidence is safe — try again shortly.";
    case "PROVIDER_TIMEOUT":
      return "The review took longer than expected. Your evidence is safe.";
    case "OUTPUT_INVALID":
      return "AI couldn't complete a reliable review of this room. Your evidence is safe.";
    case "SAFETY_REJECTED":
      return "AI couldn't review this media automatically. Your evidence is still recorded.";
    case "NO_ELIGIBLE_MEDIA":
      return "There aren't any photos ready for review in this room yet.";
    default:
      return "AI review isn't available right now. Your photos and videos are still safely recorded.";
  }
}
