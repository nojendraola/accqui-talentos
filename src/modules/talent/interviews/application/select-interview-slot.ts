import { shouldAutoAdvanceApplicationStatus, type ApplicationStatus } from "@/modules/talent/applications/domain/application-status";
import { matchOfferedInterviewSlot } from "../domain/candidate-booking";
import type { OfferedSlot } from "../domain/offered-slots";

export interface CandidateBookingSnapshot {
  applicantId: string;
  offeredSlots: unknown;
  scheduledAt: string | null;
}

export interface CandidateBookingRepository {
  findInterview(interviewId: string): Promise<CandidateBookingSnapshot | null>;
  bookAvailableSlot(interviewId: string, slot: OfferedSlot): Promise<void>;
  findApplicantStatus(applicantId: string): Promise<ApplicationStatus | null>;
  updateApplicantStatus(
    applicantId: string,
    status: ApplicationStatus,
  ): Promise<void>;
  recordApplicantStatusUpdate(input: {
    interviewId: string;
    applicantId: string;
    before: ApplicationStatus;
    after: "interview_booked";
  }): Promise<void>;
}

export interface SelectInterviewSlotDependencies {
  repository: CandidateBookingRepository;
  notifyConfirmed(interviewId: string): Promise<void>;
  logError(message: string, error: unknown): void;
}

export type SelectInterviewSlotResult =
  | { ok: true; changed: false }
  | { ok: true; changed: true; applicantId: string }
  | { ok: false; error: string };

/** Book a server-offered slot for a visitor holding the interview capability. */
export async function selectCandidateInterviewSlot(
  input: { interviewId: string; slotStartIso: string },
  dependencies: SelectInterviewSlotDependencies,
): Promise<SelectInterviewSlotResult> {
  try {
    const interview = await dependencies.repository.findInterview(input.interviewId);
    if (!interview) return { ok: false, error: "Interview not found." };

    // Preserve double-click idempotency without revalidating or re-emailing.
    if (interview.scheduledAt) return { ok: true, changed: false };

    const match = matchOfferedInterviewSlot(
      interview.offeredSlots,
      input.slotStartIso,
    );
    if (!match.ok) return match;

    await dependencies.repository.bookAvailableSlot(
      input.interviewId,
      match.slot,
    );

    const status = await dependencies.repository.findApplicantStatus(
      interview.applicantId,
    );
    if (
      status &&
      shouldAutoAdvanceApplicationStatus(status, "interview_booked")
    ) {
      await dependencies.repository.updateApplicantStatus(
        interview.applicantId,
        "interview_booked",
      );
      await dependencies.repository.recordApplicantStatusUpdate({
        interviewId: input.interviewId,
        applicantId: interview.applicantId,
        before: status,
        after: "interview_booked",
      });
    }

    try {
      await dependencies.notifyConfirmed(input.interviewId);
    } catch (error) {
      dependencies.logError(
        "selectInterviewSlot: confirmation email failed (non-fatal):",
        error,
      );
    }

    return {
      ok: true,
      changed: true,
      applicantId: interview.applicantId,
    };
  } catch (error) {
    dependencies.logError("selectInterviewSlot error:", error);
    return {
      ok: false,
      error: "Couldn't book that time right now. Please try again.",
    };
  }
}
