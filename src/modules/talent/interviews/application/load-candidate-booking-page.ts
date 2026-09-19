import { canonicalInterviewCapabilityId } from "../domain/candidate-booking";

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
  findBookingPage(
    interviewCapability: string,
  ): Promise<CandidateBookingPageData | null>;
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
  const capability = canonicalInterviewCapabilityId(interviewId);
  if (!capability) return null;
  return repository.findBookingPage(capability);
}
