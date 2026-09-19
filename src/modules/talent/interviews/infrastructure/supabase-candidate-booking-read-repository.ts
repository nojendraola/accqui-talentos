import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CandidateBookingPageRepository } from "../application/load-candidate-booking-page";

export function createSupabaseCandidateBookingReadRepository(): CandidateBookingPageRepository {
  let client: ReturnType<typeof supabaseAdmin> | undefined;
  const database = () => (client ??= supabaseAdmin());

  return {
    async findBookingPage(interviewId) {
      const { data } = await database()
        .from("interviews")
        .select(
          "scheduled_at, meeting_url, duration_minutes, applicant_id, offered_slots, interview_recording_consent, interview_transcript_consent, feedback_processing_consent",
        )
        .eq("id", interviewId)
        .maybeSingle();

      if (!data) return null;
      const interview = {
        scheduledAt: data.scheduled_at,
        meetingUrl: data.meeting_url,
        durationMinutes: data.duration_minutes,
        applicantId: data.applicant_id,
        offeredSlots: data.offered_slots,
        recordingConsent: data.interview_recording_consent,
        transcriptConsent: data.interview_transcript_consent,
        feedbackProcessingConsent: data.feedback_processing_consent,
      };
      const { data: applicant } = await database()
        .from("applicants")
        .select("full_name, role_interests")
        .eq("id", data.applicant_id)
        .maybeSingle();

      return {
        interview,
        applicant: applicant
          ? {
              fullName: applicant.full_name,
              roleInterests: applicant.role_interests,
            }
          : null,
      };
    },
  };
}
