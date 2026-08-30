import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { InterviewConsentRepository } from "../application/record-interview-consent";

export function createSupabaseInterviewConsentRepository(): InterviewConsentRepository {
  const db = supabaseAdmin();

  return {
    async interviewExists(interviewId) {
      const { data, error } = await db
        .from("interviews")
        .select("id")
        .eq("id", interviewId)
        .maybeSingle();
      if (error) throw error;
      return Boolean(data);
    },

    async saveConsent({ interviewId, choices, consentedAt }) {
      const { error } = await db
        .from("interviews")
        .update({
          interview_recording_consent: choices.recording,
          interview_transcript_consent: choices.transcript,
          feedback_processing_consent: choices.feedbackProcessing,
          consent_timestamp: consentedAt,
        })
        .eq("id", interviewId);
      if (error) throw error;
    },
  };
}
