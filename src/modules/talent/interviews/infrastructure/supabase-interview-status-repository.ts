import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { ApplicantStatusRepository } from "@/modules/talent/applications/application/update-applicant-status";

/**
 * Status persistence for interview automations.
 *
 * The lookup intentionally remains best-effort to preserve the established
 * interview workflow: an unavailable status row is a no-op, while a failed
 * status update is still surfaced to the caller.
 */
export function createSupabaseInterviewStatusRepository(): ApplicantStatusRepository {
  const db = supabaseAdmin();

  return {
    async findApplicant(applicantId) {
      const { data } = await db
        .from("applicants")
        .select("status")
        .eq("id", applicantId)
        .maybeSingle();
      if (!data) return null;
      return { status: data.status, email: null, fullName: null };
    },

    async updateStatus(applicantId, status) {
      const { error } = await db
        .from("applicants")
        .update({ status })
        .eq("id", applicantId);
      if (error) throw new Error(error.message);
    },

    async recordStatusUpdate({ applicantId, actor, before, after, reason }) {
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

    async findPortalProfileId() {
      return null;
    },
  };
}
