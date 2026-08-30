import "server-only";

import { getAppBaseUrl, getCandidateBookingPath } from "@/lib/cal/client";
import { sendInterviewInvite } from "@/lib/email/resend";
import { advanceApplicantStatus } from "@/modules/talent/applications/application/advance-applicant-status";
import type { ApproveForInterviewDependencies } from "../application/approve-for-interview";
import { createSupabaseInterviewApprovalRepository } from "./supabase-interview-approval-repository";
import { createSupabaseInterviewStatusRepository } from "./supabase-interview-status-repository";

export function createInterviewApprovalDependencies(): ApproveForInterviewDependencies {
  const applicantStatusRepository = createSupabaseInterviewStatusRepository();

  return {
    repository: createSupabaseInterviewApprovalRepository(),
    advanceApplicantStatus: async ({ applicantId, actor }) => {
      await advanceApplicantStatus(
        {
          applicantId,
          target: "interview_invited",
          reason: "interview.approve",
          actor,
        },
        applicantStatusRepository,
      );
    },
    buildBookingUrl: (interviewId) =>
      `${getAppBaseUrl()}${getCandidateBookingPath(interviewId)}`,
    sendInvite: async ({ applicantId, email, fullName, bookingUrl }) => {
      await sendInterviewInvite(email, fullName, bookingUrl, {
        entityType: "applicant",
        entityId: applicantId,
      });
    },
    now: () => new Date(),
    logError: (message, error) => console.error(message, error),
  };
}
