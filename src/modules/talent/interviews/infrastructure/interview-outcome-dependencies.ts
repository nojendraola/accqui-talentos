import "server-only";

import { advanceApplicantStatus } from "@/modules/talent/applications/application/advance-applicant-status";
import type { RecordInterviewOutcomeDependencies } from "../application/record-interview-outcome";
import { createSupabaseInterviewOutcomeRepository } from "./supabase-interview-outcome-repository";
import { createSupabaseInterviewStatusRepository } from "./supabase-interview-status-repository";

export function createInterviewOutcomeDependencies(): RecordInterviewOutcomeDependencies {
  const applicantStatusRepository = createSupabaseInterviewStatusRepository();

  return {
    repository: createSupabaseInterviewOutcomeRepository(),
    advanceApplicantStatus: async ({ applicantId, actor }) => {
      await advanceApplicantStatus(
        {
          applicantId,
          target: "interview_complete",
          reason: "interview.outcome.update",
          actor,
        },
        applicantStatusRepository,
      );
    },
    logError: (message, error) => console.error(message, error),
  };
}
