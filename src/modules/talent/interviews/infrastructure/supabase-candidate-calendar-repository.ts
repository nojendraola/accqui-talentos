import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CandidateCalendarRepository } from "../application/load-candidate-interview-calendar";

export function createSupabaseCandidateCalendarRepository(): CandidateCalendarRepository {
  let client: ReturnType<typeof supabaseAdmin> | undefined;
  const database = () => (client ??= supabaseAdmin());

  return {
    async findInterview(interviewId) {
      const { data } = await database()
        .from("interviews")
        .select("scheduled_at, duration_minutes, meeting_url")
        .eq("id", interviewId)
        .maybeSingle();

      if (!data) return null;

      return {
        scheduledAt: data.scheduled_at,
        durationMinutes: data.duration_minutes,
        meetingUrl: data.meeting_url,
      };
    },
  };
}
