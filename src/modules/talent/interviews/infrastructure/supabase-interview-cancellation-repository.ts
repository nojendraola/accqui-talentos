import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { InterviewCancellationRepository } from "../application/cancel-interview";

export function createSupabaseInterviewCancellationRepository(): InterviewCancellationRepository {
  const db = supabaseAdmin();

  return {
    async findInterview(interviewId) {
      const { data, error } = await db
        .from("interviews")
        .select("applicant_id, scheduled_at, outcome")
        .eq("id", interviewId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return {
        applicantId: data.applicant_id,
        scheduledAt: data.scheduled_at,
        outcome: data.outcome,
      };
    },

    async cancelInterview(interviewId) {
      const { error } = await db
        .from("interviews")
        .update({ outcome: "cancelled", scheduled_at: null })
        .eq("id", interviewId);
      if (error) throw new Error(error.message);
    },

    async recordCancellation({ interviewId, actor, before, after }) {
      // Audit insertion remains best-effort after the cancellation write.
      await db.from("audit_logs").insert({
        action: "interview.cancel",
        entity_type: "interview",
        entity_id: interviewId,
        actor_id: actor.userId,
        actor_email: actor.email,
        before: {
          outcome: before.outcome,
          scheduled_at: before.scheduledAt,
        },
        after: {
          outcome: after.outcome,
          scheduled_at: after.scheduledAt,
        },
      });
    },
  };
}
