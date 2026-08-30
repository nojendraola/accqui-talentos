import "server-only";

import { notifyInterviewCancelled } from "@/lib/email/interviewNotify";
import type { CancelInterviewDependencies } from "../application/cancel-interview";
import { createSupabaseInterviewCancellationRepository } from "./supabase-interview-cancellation-repository";

export function createInterviewCancellationDependencies(): CancelInterviewDependencies {
  return {
    repository: createSupabaseInterviewCancellationRepository(),
    notifyCancelled: notifyInterviewCancelled,
    logError: (message, error) => console.error(message, error),
  };
}
