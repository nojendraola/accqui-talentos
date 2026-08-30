import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CandidateBookingRepository } from "../application/select-interview-slot";

export function createSupabaseCandidateBookingRepository(): CandidateBookingRepository {
  const db = supabaseAdmin();

  return {
    async findInterview(interviewId) {
      const { data, error } = await db
        .from("interviews")
        .select("id, applicant_id, offered_slots, scheduled_at")
        .eq("id", interviewId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        applicantId: data.applicant_id,
        offeredSlots: data.offered_slots,
        scheduledAt: data.scheduled_at,
      };
    },

    async bookAvailableSlot(interviewId, slot) {
      const { error } = await db
        .from("interviews")
        .update({
          scheduled_at: slot.start,
          duration_minutes: slot.durationMinutes,
        })
        .eq("id", interviewId)
        .is("scheduled_at", null);
      if (error) throw error;
    },

    async findApplicantStatus(applicantId) {
      // Preserve the public workflow's best-effort status lookup.
      const { data } = await db
        .from("applicants")
        .select("status")
        .eq("id", applicantId)
        .maybeSingle();
      return data?.status ?? null;
    },

    async updateApplicantStatus(applicantId, status) {
      // The original self-booking flow intentionally did not fail the booking
      // on a returned status-update error. Awaiting still surfaces thrown fetch
      // failures while retaining that established result contract.
      await db.from("applicants").update({ status }).eq("id", applicantId);
    },

    async recordApplicantStatusUpdate({
      interviewId,
      applicantId,
      before,
      after,
    }) {
      await db.from("audit_logs").insert({
        action: "applicant.status.update",
        entity_type: "applicant",
        entity_id: applicantId,
        actor_email: "candidate (self-booked)",
        before: { status: before },
        after: { status: after },
        context: {
          reason: "interview.slot.select",
          interview_id: interviewId,
        },
      });
    },
  };
}
