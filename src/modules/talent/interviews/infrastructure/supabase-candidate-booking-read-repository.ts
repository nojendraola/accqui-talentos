import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CandidateBookingPageRepository } from "../application/load-candidate-booking-page";

export function createSupabaseCandidateBookingReadRepository(): CandidateBookingPageRepository {
  let client: ReturnType<typeof supabaseAdmin> | undefined;
  const database = () => (client ??= supabaseAdmin());

  return {
    async findInterview(interviewId) {
      const { data } = await database()
        .from("interviews")
        .select(
          "scheduled_at, meeting_url, duration_minutes, applicant_id, offered_slots, interview_recording_consent, interview_transcript_consent, feedback_processing_consent",
        )
        .eq("id", interviewId)
        .maybeSingle();

      if (!data) return null;

      return {
        scheduledAt: data.scheduled_at,
        meetingUrl: data.meeting_url,
        durationMinutes: data.duration_minutes,
        applicantId: data.applicant_id,
        offeredSlots: data.offered_slots,
        recordingConsent: data.interview_recording_consent,
        transcriptConsent: data.interview_transcript_consent,
        feedbackProcessingConsent: data.feedback_processing_consent,
      };
    },

    async findApplicant(applicantId) {
      const { data } = await database()
        .from("applicants")
        .select("full_name, role_interests")
        .eq("id", applicantId)
        .maybeSingle();

      if (!data) return null;

      return {
        fullName: data.full_name,
        roleInterests: data.role_interests,
      };
    },
  };
}
