import "server-only";

import { logAudit } from "@/lib/audit";
import { sendApplicationDecision, sendApplicationStatusUpdate } from "@/lib/email/resend";
import { createNotification } from "@/lib/notifications";
import type { Json } from "@/lib/supabase/types";
import type { UpdateApplicantStatusDependencies } from "../application/update-applicant-status";
import { createSupabaseApplicantStatusRepository } from "./supabase-applicant-status-repository";

export function createApplicantStatusDependencies(options: {
  inviteForInterview?: UpdateApplicantStatusDependencies["inviteForInterview"];
} = {}): UpdateApplicantStatusDependencies {
  return {
    repository: createSupabaseApplicantStatusRepository(),
    notify: async (profileId, title) => {
      await createNotification(profileId, {
        kind: "status",
        title,
        url: "/portal",
      });
    },
    sendDecisionEmail: async ({ applicantId, email, fullName, kind }) =>
      sendApplicationDecision(email, fullName, kind, {
        entityType: "applicant",
        entityId: applicantId,
      }),
    sendStatusEmail: async ({ applicantId, email, fullName, status }) =>
      sendApplicationStatusUpdate(email, fullName, status, {
        entityType: "applicant",
        entityId: applicantId,
      }),
    inviteForInterview: options.inviteForInterview,
    audit: async (event) => {
      await logAudit({
        ...event,
        after: event.after as Json,
      });
    },
    logError: (message, error) => console.error(message, error),
  };
}
