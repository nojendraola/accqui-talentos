import "server-only";

import type { RecordInterviewConsentDependencies } from "../application/record-interview-consent";
import { createSupabaseInterviewConsentRepository } from "./supabase-interview-consent-repository";

export function createInterviewConsentDependencies(): RecordInterviewConsentDependencies {
  return {
    repository: createSupabaseInterviewConsentRepository(),
    now: () => new Date(),
    logError: (message, error) => console.error(message, error),
  };
}
