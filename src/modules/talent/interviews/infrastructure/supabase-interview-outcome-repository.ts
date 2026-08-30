import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { InterviewOutcomeRepository } from "../application/record-interview-outcome";

export function createSupabaseInterviewOutcomeRepository(): InterviewOutcomeRepository {
  const db = supabaseAdmin();

  return {
    async findInterview(interviewId) {
      const { data, error } = await db
        .from("interviews")
        .select("applicant_id, outcome, notes")
        .eq("id", interviewId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return {
        applicantId: data.applicant_id,
        outcome: data.outcome,
        notes: data.notes,
      };
    },

    async updateOutcome({ interviewId, outcome, notes }) {
      const { error } = await db
        .from("interviews")
        .update({ outcome, notes })
        .eq("id", interviewId);
      if (error) throw new Error(error.message);
    },

    async recordOutcomeUpdate({ interviewId, actor, before, after }) {
      // Audit insertion remains best-effort after the primary outcome write.
      await db.from("audit_logs").insert({
        action: "interview.outcome.update",
        entity_type: "interview",
        entity_id: interviewId,
        actor_id: actor.userId,
        actor_email: actor.email,
        before,
        after,
      });
    },
  };
}
