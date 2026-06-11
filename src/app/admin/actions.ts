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
import { createNotification } from "@/lib/notifications";
import { sendApplicationDecision } from "@/lib/email/resend";

// Friendly notification copy per status (only the ones worth pinging about).
const STATUS_NOTIFICATION: Partial<Record<ApplicationStatus, string>> = {
  shortlisted: "Good news — you've been shortlisted.",
  interview_invited: "We'd like to interview you. Details inside.",
  interview_booked: "Your interview is booked.",
  offer: "There's an offer waiting for you.",
  accepted: "Welcome aboard — you're in.",
  waitlisted: "An update on your application.",
  rejected: "An update on your application.",
};

// requireAdmin is imported from @/lib/admin/guards (single source of truth).

export async function updateApplicantStatus(
  applicantId: string,
  status: string,
): Promise<{ ok: true; status: ApplicationStatus }> {
  const admin = await requireAdmin();

  if (!isApplicationStatus(status)) {
    throw new Error(`Invalid status: ${status}`);
  }

  const db = supabaseAdmin();

  // Read the current value for the audit trail (+ email/name to notify).
  const { data: current, error: readErr } = await db
    .from("applicants")
    .select("status, email, full_name")
    .eq("id", applicantId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Applicant not found");

  const before = current.status;

  const { error: updateErr } = await db
    .from("applicants")
    .update({ status })
    .eq("id", applicantId);
  if (updateErr) throw new Error(updateErr.message);

  // Decision emails go out only on this human-decision path — an admin chose
  // the status here. The auto-advance helper bypasses this action on purpose.
  const decisionKind =
    status === "rejected"
      ? ("not_selected" as const)
      : status === "waitlisted"
        ? ("waitlisted" as const)
        : null;
  const willAttemptDecisionEmail = Boolean(decisionKind && current.email);

  // Audit log — best effort; never block the status update on logging.
  await db.from("audit_logs").insert({
    action: "applicant.status.update",
    entity_type: "applicant",
    entity_id: applicantId,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: { status: before },
    after: willAttemptDecisionEmail
      ? { status, decision_email: "attempted" }
      : { status },
  });

  // Notify the applicant in-app — only if they have a portal account
  // (a profiles row matching their email) and this status is worth pinging.
  const message = STATUS_NOTIFICATION[status];
  if (message && current.email) {
    const { data: profile } = await db
      .from("profiles")
      .select("id")
      .eq("email", current.email.toLowerCase())
      .maybeSingle();
    if (profile) {
      await createNotification(profile.id, {
        kind: "status",
        title: message,
        url: "/portal",
      });
    }
  }

  // Decision email — best effort; never block the status update on email.
  // The template pause still applies: the loader returns null when an admin
  // disables the template, and the sender no-ops without a Resend key.
  if (decisionKind && current.email) {
    try {
      await sendApplicationDecision(
        current.email,
        current.full_name ?? "",
        decisionKind,
      );
    } catch (emailErr) {
      console.error("[admin] decision email failed (non-fatal):", emailErr);
    }
  }

  revalidatePath(`/admin/applications/${applicantId}`);
  revalidatePath("/admin/applications");
  revalidatePath("/admin");

  return { ok: true, status };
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
