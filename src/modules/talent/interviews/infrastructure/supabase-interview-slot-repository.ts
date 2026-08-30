import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/types";
import type { InterviewSlotRepository } from "../application/offer-interview-slots";

export function createSupabaseInterviewSlotRepository(): InterviewSlotRepository {
  const db = supabaseAdmin();

  return {
    async findInterview(interviewId) {
      const { data, error } = await db
        .from("interviews")
        .select("id, applicant_id, offered_slots, scheduled_at")
        .eq("id", interviewId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return {
        id: data.id,
        applicantId: data.applicant_id,
        offeredSlots: data.offered_slots,
        scheduledAt: data.scheduled_at,
      };
    },

    async replaceOfferedSlots(interviewId, slots) {
      const { error } = await db
        .from("interviews")
        .update({ offered_slots: slots as unknown as Json })
        .eq("id", interviewId);
      if (error) throw new Error(error.message);
    },

    async recordSlotOffer({ interviewId, actor, before, after }) {
      // Audit logging remains best-effort: a returned insert error does not
      // invalidate the primary interview update that has already succeeded.
      await db.from("audit_logs").insert({
        action: "interview.slots.offer",
        entity_type: "interview",
        entity_id: interviewId,
        actor_id: actor.userId,
        actor_email: actor.email,
        before: { offered_slots: before as Json },
        after: { offered_slots: after as unknown as Json },
      });
    },

    async findCandidate(applicantId) {
      // Preserve the previous best-effort lookup. A returned read error simply
      // means there is no recipient; thrown failures are handled by the use case.
      const { data } = await db
        .from("applicants")
        .select("email, full_name")
        .eq("id", applicantId)
        .maybeSingle();
      if (!data) return null;
      return { email: data.email, fullName: data.full_name };
    },
  };
}
