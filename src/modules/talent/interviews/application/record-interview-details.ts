import {
  normalizeInterviewDetails,
  shouldNotifyInterviewConfirmation,
  type InterviewDetailsDraft,
  type NormalizedInterviewDetails,
} from "../domain/interview-details";

export interface InterviewDetailsActor {
  userId: string;
  email: string;
}

export interface InterviewDetailsSnapshot extends NormalizedInterviewDetails {
  applicantId: string;
}

export interface InterviewDetailsRepository {
  findInterview(interviewId: string): Promise<InterviewDetailsSnapshot | null>;
  updateDetails(
    interviewId: string,
    details: NormalizedInterviewDetails,
  ): Promise<void>;
  recordDetailsUpdate(input: {
    interviewId: string;
    actor: InterviewDetailsActor;
    before: NormalizedInterviewDetails;
    after: NormalizedInterviewDetails;
  }): Promise<void>;
}

export interface RecordInterviewDetailsDependencies {
  repository: InterviewDetailsRepository;
  advanceApplicantStatus(input: {
    applicantId: string;
    actor: InterviewDetailsActor;
  }): Promise<void>;
  notifyConfirmed(input: {
    interviewId: string;
    updated: boolean;
  }): Promise<void>;
  logError(message: string, error: unknown): void;
}

export type RecordInterviewDetailsResult =
  | { ok: true; applicantId: string }
  | { ok: false; error: string };

/** Record booking details for an interview on behalf of an authorised admin. */
export async function recordDetailsForInterview(
  input: {
    interviewId: string;
    details: InterviewDetailsDraft;
    actor: InterviewDetailsActor;
  },
  dependencies: RecordInterviewDetailsDependencies,
): Promise<RecordInterviewDetailsResult> {
  try {
    const current = await dependencies.repository.findInterview(input.interviewId);
    if (!current) return { ok: false, error: "Interview not found." };

    const normalization = normalizeInterviewDetails(input.details);
    if (!normalization.ok) return normalization;

    const previousDetails: NormalizedInterviewDetails = {
      scheduledAt: current.scheduledAt,
      meetingUrl: current.meetingUrl,
    };
    await dependencies.repository.updateDetails(
      input.interviewId,
      normalization.details,
    );
    await dependencies.repository.recordDetailsUpdate({
      interviewId: input.interviewId,
      actor: input.actor,
      before: previousDetails,
      after: normalization.details,
    });

    if (normalization.details.scheduledAt) {
      await dependencies.advanceApplicantStatus({
        applicantId: current.applicantId,
        actor: input.actor,
      });
    }

    if (
      shouldNotifyInterviewConfirmation(previousDetails, normalization.details)
    ) {
      try {
        await dependencies.notifyConfirmed({
          interviewId: input.interviewId,
          updated: Boolean(current.scheduledAt),
        });
      } catch (error) {
        dependencies.logError(
          "recordInterviewDetails: email failed (non-fatal):",
          error,
        );
      }
    }

    return { ok: true, applicantId: current.applicantId };
  } catch (error) {
    dependencies.logError("recordInterviewDetails error:", error);
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Could not save interview details.",
    };
  }
}
