import {
  isDecisiveInterviewOutcome,
  normalizeInterviewOutcomeNotes,
  type InterviewOutcome,
} from "../domain/outcome";

export interface InterviewOutcomeActor {
  userId: string;
  email: string;
}

export interface InterviewOutcomeSnapshot {
  applicantId: string;
  outcome: InterviewOutcome;
  notes: string | null;
}

export interface InterviewOutcomeRepository {
  findInterview(interviewId: string): Promise<InterviewOutcomeSnapshot | null>;
  updateOutcome(input: {
    interviewId: string;
    outcome: InterviewOutcome;
    notes: string | null;
  }): Promise<void>;
  recordOutcomeUpdate(input: {
    interviewId: string;
    actor: InterviewOutcomeActor;
    before: { outcome: InterviewOutcome; notes: string | null };
    after: { outcome: InterviewOutcome; notes: string | null };
  }): Promise<void>;
}

export interface RecordInterviewOutcomeDependencies {
  repository: InterviewOutcomeRepository;
  advanceApplicantStatus(input: {
    applicantId: string;
    actor: InterviewOutcomeActor;
  }): Promise<void>;
  logError(message: string, error: unknown): void;
}

export type RecordInterviewOutcomeResult =
  | { ok: true; applicantId: string }
  | { ok: false; error: string };

/** Record a validated outcome for an interview on behalf of an authorised admin. */
export async function recordOutcomeForInterview(
  input: {
    interviewId: string;
    outcome: InterviewOutcome;
    notes?: string | null;
    actor: InterviewOutcomeActor;
  },
  dependencies: RecordInterviewOutcomeDependencies,
): Promise<RecordInterviewOutcomeResult> {
  try {
    const current = await dependencies.repository.findInterview(input.interviewId);
    if (!current) return { ok: false, error: "Interview not found." };

    const notes = normalizeInterviewOutcomeNotes(input.notes);
    await dependencies.repository.updateOutcome({
      interviewId: input.interviewId,
      outcome: input.outcome,
      notes,
    });
    await dependencies.repository.recordOutcomeUpdate({
      interviewId: input.interviewId,
      actor: input.actor,
      before: { outcome: current.outcome, notes: current.notes },
      after: { outcome: input.outcome, notes },
    });

    if (isDecisiveInterviewOutcome(input.outcome)) {
      await dependencies.advanceApplicantStatus({
        applicantId: current.applicantId,
        actor: input.actor,
      });
    }

    return { ok: true, applicantId: current.applicantId };
  } catch (error) {
    dependencies.logError("recordInterviewOutcome error:", error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not save outcome.",
    };
  }
}
