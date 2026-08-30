import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { ApplicantStatusRepository } from "../application/update-applicant-status";

export function createSupabaseApplicantStatusRepository(): ApplicantStatusRepository {
  const db = supabaseAdmin();

  return {
    async findApplicant(applicantId) {
      const { data, error } = await db
        .from("applicants")
        .select("status, email, full_name")
        .eq("id", applicantId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return {
        status: data.status,
        email: data.email,
        fullName: data.full_name,
      };
    },

    async updateStatus(applicantId, status) {
      const { error } = await db
        .from("applicants")
        .update({ status })
        .eq("id", applicantId);
      if (error) throw new Error(error.message);
    },

    async recordStatusUpdate({ applicantId, actor, before, after, reason }) {
      // Best-effort by established contract: this insert never blocks the
      // already-committed primary status update.
      await db.from("audit_logs").insert({
        action: "applicant.status.update",
        entity_type: "applicant",
        entity_id: applicantId,
        actor_id: actor.userId,
        actor_email: actor.email,
        before: { status: before },
        after: { status: after },
        ...(reason ? { context: { reason } } : {}),
      });
    },

    async findPortalProfileId(email) {
      const { data } = await db
        .from("profiles")
        .select("id")
        .eq("email", email)
        .maybeSingle();
      return data?.id ?? null;
    },
  };
}
