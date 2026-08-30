import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { InterviewDecisionRepository } from "../application/record-interview-decision";

/** Supabase implementation kept outside both the domain and application layers. */
export function createSupabaseInterviewDecisionRepository(): InterviewDecisionRepository {
  const db = supabaseAdmin();

  return {
    async findApplicantId(interviewId) {
      const { data, error } = await db
        .from("interviews")
        .select("id, applicant_id")
        .eq("id", interviewId)
        .maybeSingle();

      if (error) return { ok: false, error };
      return { ok: true, value: data?.applicant_id ?? null };
    },

    async updateOutcome(interviewId, outcome) {
      const { error } = await db
        .from("interviews")
        .update({ outcome })
        .eq("id", interviewId);

      return error ? { ok: false, error } : { ok: true, value: undefined };
    },
  };
}
