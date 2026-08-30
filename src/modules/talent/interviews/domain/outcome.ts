/** Persisted interview outcomes, independent of generated database types. */
export const INTERVIEW_OUTCOMES = [
  "pending",
  "passed",
  "failed",
  "no_show",
  "rescheduled",
  "cancelled",
] as const;

export type InterviewOutcome = (typeof INTERVIEW_OUTCOMES)[number];

const DECISIVE_INTERVIEW_OUTCOMES: ReadonlySet<InterviewOutcome> = new Set([
  "passed",
  "failed",
  "no_show",
]);

export function isInterviewOutcome(value: string): value is InterviewOutcome {
  return (INTERVIEW_OUTCOMES as readonly string[]).includes(value);
}

/** Whether an outcome means the interview has actually taken place. */
export function isDecisiveInterviewOutcome(
  outcome: InterviewOutcome,
): boolean {
  return DECISIVE_INTERVIEW_OUTCOMES.has(outcome);
}

/** Admin notes are trimmed and persisted as null when empty. */
export function normalizeInterviewOutcomeNotes(
  notes?: string | null,
): string | null {
  const normalized = (notes ?? "").trim();
  return normalized.length > 0 ? normalized : null;
}

export interface InterviewCancellationTransition {
  outcome: "cancelled";
  scheduledAt: null;
}

/** Cancelling always clears the booked time on every product surface. */
export function cancelInterviewTransition(): InterviewCancellationTransition {
  return { outcome: "cancelled", scheduledAt: null };
}
