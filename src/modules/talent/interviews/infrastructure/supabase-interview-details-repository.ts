import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { InterviewDetailsRepository } from "../application/record-interview-details";

export function createSupabaseInterviewDetailsRepository(): InterviewDetailsRepository {
  const db = supabaseAdmin();

  return {
    async findInterview(interviewId) {
      const { data, error } = await db
        .from("interviews")
        .select("applicant_id, scheduled_at, meeting_url")
        .eq("id", interviewId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return {
        applicantId: data.applicant_id,
        scheduledAt: data.scheduled_at,
        meetingUrl: data.meeting_url,
      };
    },

    async updateDetails(interviewId, details) {
      const { error } = await db
        .from("interviews")
        .update({
          scheduled_at: details.scheduledAt,
          meeting_url: details.meetingUrl,
        })
        .eq("id", interviewId);
      if (error) throw new Error(error.message);
    },

    async recordDetailsUpdate({ interviewId, actor, before, after }) {
      // Keep audit insertion best-effort after the primary write.
      await db.from("audit_logs").insert({
        action: "interview.details.update",
        entity_type: "interview",
        entity_id: interviewId,
        actor_id: actor.userId,
        actor_email: actor.email,
        before: {
          scheduled_at: before.scheduledAt,
          meeting_url: before.meetingUrl,
        },
        after: {
          scheduled_at: after.scheduledAt,
          meeting_url: after.meetingUrl,
        },
      });
    },
  };
}
