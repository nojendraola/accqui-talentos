import "server-only";

import { getAppBaseUrl, getCandidateBookingPath } from "@/lib/cal/client";
import { sendInterviewInvite } from "@/lib/email/resend";
import type { OfferInterviewSlotsDependencies } from "../application/offer-interview-slots";
import { createSupabaseInterviewSlotRepository } from "./supabase-interview-slot-repository";

export function createInterviewSlotDependencies(): OfferInterviewSlotsDependencies {
  return {
    repository: createSupabaseInterviewSlotRepository(),
    buildBookingUrl: (interviewId) =>
      `${getAppBaseUrl()}${getCandidateBookingPath(interviewId)}`,
    sendInvite: async ({ applicantId, email, fullName, bookingUrl }) => {
      await sendInterviewInvite(email, fullName, bookingUrl, {
        entityType: "applicant",
        entityId: applicantId,
      });
    },
    logError: (message, error) => console.error(message, error),
  };
}
