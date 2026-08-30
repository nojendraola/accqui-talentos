"use server";

// Public mutations for the candidate booking page.
//
// The visitor is NOT authenticated — the interview-id UUID in the link is the
// capability, exactly as it is on the booking page. We validate that the id
// looks like a UUID before delegating to application use cases. Privileged
// persistence remains isolated in server-only infrastructure adapters.

import { recordCandidateInterviewConsent } from "@/modules/talent/interviews/application/record-interview-consent";
import { selectCandidateInterviewSlot } from "@/modules/talent/interviews/application/select-interview-slot";
import { isInterviewCapabilityId } from "@/modules/talent/interviews/domain/candidate-booking";
import type { InterviewConsentChoices } from "@/modules/talent/interviews/domain/interview-consent";
import { createCandidateBookingDependencies } from "@/modules/talent/interviews/infrastructure/candidate-booking-dependencies";
import { createInterviewConsentDependencies } from "@/modules/talent/interviews/infrastructure/interview-consent-dependencies";
import { revalidateCandidateBooking } from "@/modules/talent/interviews/presentation/revalidate-candidate-booking";

/**
 * Record a candidate's interview consent choices.
 *
 * Validates that the interviewId is a well-formed UUID and that an interview
 * row exists for it, then writes the three consent booleans and a timestamp.
 * Returns { ok: true } on success, { ok: false, error } on failure.
 */
export async function recordInterviewConsent(
  interviewId: string,
  consents: InterviewConsentChoices,
): Promise<{ ok: boolean; error?: string }> {
  // Guard: UUID format check keeps malformed ids from hitting the DB.
  if (!isInterviewCapabilityId(interviewId)) {
    return { ok: false, error: "Invalid interview link." };
  }

  return recordCandidateInterviewConsent(
    { interviewId, choices: consents },
    createInterviewConsentDependencies(),
  );
}

/**
 * Record the candidate's chosen interview slot.
 *
 * Unauthenticated — the interview-id UUID is the capability (same as consent).
 * The chosen start time is re-validated SERVER-SIDE against the admin-offered
 * slots (never trust the client). On success it sets scheduled_at + duration and
 * advances the applicant to 'interview_booked' (forward-only, never resurrecting
 * a terminal state), attributing the audit row to the candidate. Idempotent: if
 * a time is already booked it returns ok without changing anything.
 */
export async function selectInterviewSlot(
  interviewId: string,
  slotStartIso: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isInterviewCapabilityId(interviewId)) {
    return { ok: false, error: "Invalid interview link." };
  }
  const result = await selectCandidateInterviewSlot(
    { interviewId, slotStartIso },
    createCandidateBookingDependencies(),
  );
  if (!result.ok) return result;
  if (!result.changed) return { ok: true };

  try {
    revalidateCandidateBooking(result.applicantId);
    return { ok: true };
  } catch (error) {
    console.error("selectInterviewSlot error:", error);
    return {
      ok: false,
      error: "Couldn't book that time right now. Please try again.",
    };
  }
}
