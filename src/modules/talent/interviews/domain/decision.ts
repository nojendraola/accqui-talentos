import type { ApplicationStatus } from "@/modules/talent/applications/domain/application-status";
import type { InterviewOutcome } from "./outcome";

/**
 * Human decisions supported by the interview workspace.
 *
 * This module is deliberately framework-free: HTTP validation, Supabase row
 * types and Next.js cache invalidation all belong outside the domain.
 */
export const INTERVIEW_DECISIONS = [
  "move_to_next_stage",
  "offer",
  "waitlist",
  "second_interview",
  "keep_warm",
  "not_selected",
  "reject",
] as const;

export type InterviewDecision = (typeof INTERVIEW_DECISIONS)[number];

export type RecordedInterviewOutcome = Extract<
  InterviewOutcome,
  "passed" | "failed"
>;

export type DecisionApplicantStatus = Extract<
  ApplicationStatus,
  "offer" | "interview_complete" | "waitlisted" | "rejected"
>;

export interface InterviewDecisionTransition {
  outcome: RecordedInterviewOutcome;
  applicantStatus: DecisionApplicantStatus;
}

/**
 * Translate a human decision into the two existing state changes.
 *
 * Exhaustive by construction: adding a decision above makes this function
 * fail type-checking until its persisted meaning is chosen explicitly.
 */
export function mapInterviewDecision(
  decision: InterviewDecision,
): InterviewDecisionTransition {
  switch (decision) {
    case "offer":
      return { outcome: "passed", applicantStatus: "offer" };
    case "move_to_next_stage":
    case "second_interview":
      return { outcome: "passed", applicantStatus: "interview_complete" };
    case "keep_warm":
      return { outcome: "passed", applicantStatus: "waitlisted" };
    case "waitlist":
      return { outcome: "failed", applicantStatus: "waitlisted" };
    case "not_selected":
    case "reject":
      return { outcome: "failed", applicantStatus: "rejected" };
  }
}
