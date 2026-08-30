import type { ApplicantStatusActor } from "@/modules/talent/applications/application/update-applicant-status";

export interface InterviewApprovalApplicant {
  id: string;
  email: string;
  fullName: string;
}

export interface InterviewApprovalRepository {
  findApplicant(applicantId: string): Promise<InterviewApprovalApplicant | null>;
  findLatestInterviewId(applicantId: string): Promise<string | null>;
  createInterview(input: {
    applicantId: string;
    approvedBy: string;
    approvedAt: string;
  }): Promise<string>;
  recordApproval(input: {
    interviewId: string;
    applicantId: string;
    actor: ApplicantStatusActor;
  }): Promise<void>;
}

export interface ApproveForInterviewDependencies {
  repository: InterviewApprovalRepository;
  advanceApplicantStatus(input: {
    applicantId: string;
    actor: ApplicantStatusActor;
  }): Promise<void>;
  buildBookingUrl(interviewId: string): string;
  sendInvite(input: {
    applicantId: string;
    email: string;
    fullName: string;
    bookingUrl: string;
  }): Promise<void>;
  now(): Date;
  logError(message: string, error: unknown): void;
}

export type ApproveForInterviewResult =
  | { ok: true; interviewId: string }
  | { ok: false; error: string };

/**
 * Approve an applicant for interview on behalf of an already-authorised admin.
 *
 * Existing interviews are reused, application status only moves forward, and
 * invite email remains best-effort. Persistence failures keep the established
 * error-as-result contract used by the admin UI.
 */
export async function approveApplicantForInterview(
  input: { applicantId: string; actor: ApplicantStatusActor },
  dependencies: ApproveForInterviewDependencies,
): Promise<ApproveForInterviewResult> {
  try {
    const applicant = await dependencies.repository.findApplicant(input.applicantId);
    if (!applicant) return { ok: false, error: "Applicant not found." };

    let interviewId = await dependencies.repository.findLatestInterviewId(
      input.applicantId,
    );
    if (!interviewId) {
      interviewId = await dependencies.repository.createInterview({
        applicantId: input.applicantId,
        approvedBy: input.actor.userId,
        approvedAt: dependencies.now().toISOString(),
      });
      await dependencies.repository.recordApproval({
        interviewId,
        applicantId: input.applicantId,
        actor: input.actor,
      });
    }

    await dependencies.advanceApplicantStatus({
      applicantId: input.applicantId,
      actor: input.actor,
    });

    try {
      await dependencies.sendInvite({
        applicantId: input.applicantId,
        email: applicant.email,
        fullName: applicant.fullName,
        bookingUrl: dependencies.buildBookingUrl(interviewId),
      });
    } catch (error) {
      dependencies.logError("approveForInterview: invite email failed:", error);
    }

    return { ok: true, interviewId };
  } catch (error) {
    dependencies.logError("approveForInterview error:", error);
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : "Could not approve for interview.",
    };
  }
}
