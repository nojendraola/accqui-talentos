import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { InterviewApprovalRepository } from "../application/approve-for-interview";

export function createSupabaseInterviewApprovalRepository(): InterviewApprovalRepository {
  const db = supabaseAdmin();

  return {
    async findApplicant(applicantId) {
      const { data, error } = await db
        .from("applicants")
        .select("id, full_name, email")
        .eq("id", applicantId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return {
        id: data.id,
        email: data.email,
        fullName: data.full_name,
      };
    },

    async findLatestInterviewId(applicantId) {
      // Preserve the established best-effort lookup: a read error behaves as
      // "not found" and lets the create path report its own definitive result.
      const { data } = await db
        .from("interviews")
        .select("id")
        .eq("applicant_id", applicantId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data?.id ?? null;
    },

    async createInterview({ applicantId, approvedBy, approvedAt }) {
      const { data, error } = await db
        .from("interviews")
        .insert({
          applicant_id: applicantId,
          approved_by: approvedBy,
          approved_at: approvedAt,
          outcome: "pending",
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return data.id;
    },

    async recordApproval({ interviewId, applicantId, actor }) {
      // Best-effort by existing contract; a logging failure does not undo the
      // interview row that was already created.
      await db.from("audit_logs").insert({
        action: "interview.approve",
        entity_type: "interview",
        entity_id: interviewId,
        actor_id: actor.userId,
        actor_email: actor.email,
        after: { applicant_id: applicantId, outcome: "pending" },
      });
    },
  };
}
