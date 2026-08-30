"use server";

// Admin server actions. Every action re-verifies the caller is an admin via
// the session client before doing anything privileged — the layout guard is
// not enough on its own, since server actions are independently callable
// endpoints. We use supabaseAdmin() for the writes (RLS bypass) only after
// that check passes.
import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/admin/guards";
import { isApplicationStatus, type ApplicationStatus } from "@/lib/admin/status";
import { updateApplicantStatusForAdmin } from "@/modules/talent/applications/application/update-applicant-status";
import { createApplicantStatusDependencies } from "@/modules/talent/applications/infrastructure/applicant-status-dependencies";
import { revalidateApplicantStatus } from "@/modules/talent/applications/presentation/revalidate-applicant-status";
import { approveApplicantForInterview } from "@/modules/talent/interviews/application/approve-for-interview";
import { createInterviewApprovalDependencies } from "@/modules/talent/interviews/infrastructure/interview-approval-dependencies";
import { revalidateInterviewApproval } from "@/modules/talent/interviews/presentation/revalidate-interview-approval";

// requireAdmin is imported from @/lib/admin/guards (single source of truth).

export async function updateApplicantStatus(
  applicantId: string,
  status: string,
): Promise<{ ok: true; status: ApplicationStatus }> {
  const admin = await requireAdmin();

  if (!isApplicationStatus(status)) {
    throw new Error(`Invalid status: ${status}`);
  }

  const result = await updateApplicantStatusForAdmin(
    { applicantId, status, actor: admin },
    createApplicantStatusDependencies({
      inviteForInterview: async (id) => {
        const approval = await approveApplicantForInterview(
          { applicantId: id, actor: admin },
          createInterviewApprovalDependencies(),
        );
        if (approval.ok) revalidateInterviewApproval(id);
        return approval;
      },
    }),
  );

  revalidateApplicantStatus(applicantId);
  return result;
}

export async function saveFounderNote(
  applicantId: string,
  note: string,
): Promise<{ ok: true; savedAt: string }> {
  const admin = await requireAdmin();

  const trimmed = note.trim();
  const db = supabaseAdmin();

  // applicants has no notes column, so we persist founder notes as audit_logs
  // rows (action='applicant.note'). The candidate profile reads the latest such
  // row to show the current note. Append-only — keeps a history for free.
  const { error } = await db.from("audit_logs").insert({
    action: "applicant.note",
    entity_type: "applicant",
    entity_id: applicantId,
    actor_id: admin.userId,
    actor_email: admin.email,
    after: { note: trimmed },
  });
  if (error) throw new Error(error.message);

  revalidatePath(`/admin/applications/${applicantId}`);

  return { ok: true, savedAt: new Date().toISOString() };
}
