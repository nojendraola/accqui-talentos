import "server-only";

import { notifyInterviewConfirmed } from "@/lib/email/interviewNotify";
import { advanceApplicantStatus } from "@/modules/talent/applications/application/advance-applicant-status";
import type { RecordInterviewDetailsDependencies } from "../application/record-interview-details";
import { createSupabaseInterviewDetailsRepository } from "./supabase-interview-details-repository";
import { createSupabaseInterviewStatusRepository } from "./supabase-interview-status-repository";

export function createInterviewDetailsDependencies(): RecordInterviewDetailsDependencies {
  const applicantStatusRepository = createSupabaseInterviewStatusRepository();

  return {
    repository: createSupabaseInterviewDetailsRepository(),
    advanceApplicantStatus: async ({ applicantId, actor }) => {
      await advanceApplicantStatus(
        {
          applicantId,
          target: "interview_booked",
          reason: "interview.details.update",
          actor,
        },
        applicantStatusRepository,
      );
    },
    notifyConfirmed: async ({ interviewId, updated }) => {
      await notifyInterviewConfirmed(interviewId, { updated });
    },
    logError: (message, error) => console.error(message, error),
  };
}
