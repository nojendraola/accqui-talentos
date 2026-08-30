import {
  cancelInterviewTransition,
  type InterviewOutcome,
} from "../domain/outcome";

export interface InterviewCancellationActor {
  userId: string;
  email: string;
}

export interface InterviewCancellationSnapshot {
  applicantId: string;
  outcome: InterviewOutcome;
  scheduledAt: string | null;
}

export interface InterviewCancellationRepository {
  findInterview(
    interviewId: string,
  ): Promise<InterviewCancellationSnapshot | null>;
  cancelInterview(interviewId: string): Promise<void>;
  recordCancellation(input: {
    interviewId: string;
    actor: InterviewCancellationActor;
    before: { outcome: InterviewOutcome; scheduledAt: string | null };
    after: { outcome: "cancelled"; scheduledAt: null };
  }): Promise<void>;
}

export interface CancelInterviewDependencies {
  repository: InterviewCancellationRepository;
  notifyCancelled(interviewId: string): Promise<void>;
  logError(message: string, error: unknown): void;
}

export type CancelInterviewResult =
  | { ok: true; applicantId: string }
  | { ok: false; error: string };

/** Cancel an interview on behalf of an already-authorised administrator. */
export async function cancelInterviewForAdmin(
  input: { interviewId: string; actor: InterviewCancellationActor },
  dependencies: CancelInterviewDependencies,
): Promise<CancelInterviewResult> {
  try {
    const current = await dependencies.repository.findInterview(input.interviewId);
    if (!current) return { ok: false, error: "Interview not found." };

    const transition = cancelInterviewTransition();
    await dependencies.repository.cancelInterview(input.interviewId);
    await dependencies.repository.recordCancellation({
      interviewId: input.interviewId,
      actor: input.actor,
      before: {
        outcome: current.outcome,
        scheduledAt: current.scheduledAt,
      },
      after: transition,
    });

    try {
      await dependencies.notifyCancelled(input.interviewId);
    } catch (error) {
      dependencies.logError(
        "cancelInterview: cancellation email failed (non-fatal):",
        error,
      );
    }

    return { ok: true, applicantId: current.applicantId };
  } catch (error) {
    dependencies.logError("cancelInterview error:", error);
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Could not cancel the interview.",
    };
  }
}
