import { isInterviewCapabilityId } from "../domain/candidate-booking";

export interface CandidateBookingPageInterview {
  scheduledAt: string | null;
  meetingUrl: string | null;
  durationMinutes: number | null;
  applicantId: string;
  offeredSlots: unknown;
  recordingConsent: boolean;
  transcriptConsent: boolean;
  feedbackProcessingConsent: boolean;
}

export interface CandidateBookingPageApplicant {
  fullName: string;
  roleInterests: string[];
}

export interface CandidateBookingPageData {
  interview: CandidateBookingPageInterview;
  applicant: CandidateBookingPageApplicant | null;
}

export interface CandidateBookingPageRepository {
  findInterview(
    interviewId: string,
  ): Promise<CandidateBookingPageInterview | null>;
  findApplicant(
    applicantId: string,
  ): Promise<CandidateBookingPageApplicant | null>;
}

/**
 * Resolve the minimum read model needed by the unauthenticated booking page.
 * The interview UUID is the capability, so malformed values must be rejected
 * before a privileged repository is touched.
 */
export async function loadCandidateBookingPage(
  interviewId: string,
  repository: CandidateBookingPageRepository,
): Promise<CandidateBookingPageData | null> {
  if (!isInterviewCapabilityId(interviewId)) return null;

  const interview = await repository.findInterview(interviewId);
  if (!interview) return null;

  const applicant = await repository.findApplicant(interview.applicantId);
  return { interview, applicant };
}
