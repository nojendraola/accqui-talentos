import "server-only";

import { notifyInterviewConfirmed } from "@/lib/email/interviewNotify";
import type { SelectInterviewSlotDependencies } from "../application/select-interview-slot";
import { createSupabaseCandidateBookingRepository } from "./supabase-candidate-booking-repository";

export function createCandidateBookingDependencies(): SelectInterviewSlotDependencies {
  return {
    repository: createSupabaseCandidateBookingRepository(),
    notifyConfirmed: notifyInterviewConfirmed,
    logError: (message, error) => console.error(message, error),
  };
}
