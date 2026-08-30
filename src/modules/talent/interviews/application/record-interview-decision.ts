import {
  mapInterviewDecision,
  type DecisionApplicantStatus,
  type InterviewDecision,
  type RecordedInterviewOutcome,
} from "../domain/decision";

export type RepositoryResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: unknown };

export interface InterviewDecisionRepository {
  findApplicantId(interviewId: string): Promise<RepositoryResult<string | null>>;
  updateOutcome(
    interviewId: string,
    outcome: RecordedInterviewOutcome,
  ): Promise<RepositoryResult<void>>;
}

export interface InterviewDecisionAuditEvent {
  action: "interview.decision_changed";
  entityType: "interview";
  entityId: string;
  actorId: string;
  actorEmail: string;
  interviewId: string;
  metadata: {
    decision: InterviewDecision;
    status: DecisionApplicantStatus;
    outcome: RecordedInterviewOutcome;
  };
}

export interface RecordInterviewDecisionDependencies {
  repository: InterviewDecisionRepository;
  updateApplicantStatus(
    applicantId: string,
    status: DecisionApplicantStatus,
  ): Promise<void>;
  audit(event: InterviewDecisionAuditEvent): Promise<void>;
}

export interface RecordInterviewDecisionInput {
  interviewId: string;
  decision: InterviewDecision;
  actor: { userId: string; email: string };
}

export type RecordInterviewDecisionResult =
  | { ok: true; status: DecisionApplicantStatus }
  | { ok: false; reason: "INTERVIEW_LOAD_FAILED"; error: unknown }
  | { ok: false; reason: "INTERVIEW_NOT_FOUND" }
  | { ok: false; reason: "OUTCOME_UPDATE_FAILED"; error: unknown }
  | {
      ok: false;
      reason: "APPLICANT_STATUS_UPDATE_FAILED";
      error: unknown;
      status: DecisionApplicantStatus;
    };

/**
 * Record a post-interview decision for an already-authorised administrator.
 *
 * The ordering intentionally preserves the production contract: the interview
 * outcome is committed first, and a later applicant-status failure does not
 * roll it back. Changing that partial-success behaviour requires a separate,
 * product-approved change rather than being smuggled into this extraction.
 */
export async function recordInterviewDecision(
  input: RecordInterviewDecisionInput,
  dependencies: RecordInterviewDecisionDependencies,
): Promise<RecordInterviewDecisionResult> {
  const transition = mapInterviewDecision(input.decision);
  const loaded = await dependencies.repository.findApplicantId(input.interviewId);

  if (!loaded.ok) {
    return {
      ok: false,
      reason: "INTERVIEW_LOAD_FAILED",
      error: loaded.error,
    };
  }
  if (!loaded.value) {
    return { ok: false, reason: "INTERVIEW_NOT_FOUND" };
  }

  const updated = await dependencies.repository.updateOutcome(
    input.interviewId,
    transition.outcome,
  );
  if (!updated.ok) {
    return {
      ok: false,
      reason: "OUTCOME_UPDATE_FAILED",
      error: updated.error,
    };
  }

  try {
    await dependencies.updateApplicantStatus(
      loaded.value,
      transition.applicantStatus,
    );
  } catch (error) {
    return {
      ok: false,
      reason: "APPLICANT_STATUS_UPDATE_FAILED",
      error,
      status: transition.applicantStatus,
    };
  }

  await dependencies.audit({
    action: "interview.decision_changed",
    entityType: "interview",
    entityId: input.interviewId,
    actorId: input.actor.userId,
    actorEmail: input.actor.email,
    interviewId: input.interviewId,
    metadata: {
      decision: input.decision,
      status: transition.applicantStatus,
      outcome: transition.outcome,
    },
  });

  return { ok: true, status: transition.applicantStatus };
}
