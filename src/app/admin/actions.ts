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
import { logAudit } from "@/lib/audit";
import { sendApplicationDecision, sendApplicationStatusUpdate } from "@/lib/email/resend";
import { approveForInterview } from "@/app/admin/interviews/actions";

// Forward milestones an admin can set that warrant a "good news" email to the
// applicant. 'interview_invited' is deliberately NOT here — it is handled below
// by delegating to approveForInterview, so the candidate receives a real /book
// booking link instead of a linkless "we'll follow up" ping. Internal states
// (new / ai_reviewed / manual_review / interview_booked / interview_complete /
// task_sent / withdrawn) send NO email. Rejected/waitlisted go through
// sendApplicationDecision below.
const FORWARD_EMAIL_STATUSES = new Set<ApplicationStatus>([
  "shortlisted",
  "offer",
  "accepted",
]);

// Friendly notification copy per status (only the ones worth pinging about).
const STATUS_NOTIFICATION: Partial<Record<ApplicationStatus, string>> = {
  shortlisted: "Good news: you've been shortlisted.",
  interview_invited: "We'd like to interview you. Details inside.",
  interview_booked: "Your interview is booked.",
  offer: "There's an offer waiting for you.",
  accepted: "Welcome aboard. You're in.",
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

  // Audit log — best effort; never block the status update on logging.
  // Deliberately says nothing about the decision email here: the email hasn't
  // been attempted yet, and the audit must never claim an outcome that hasn't
  // happened. The true email outcome is recorded AFTER the send, below.
  await db.from("audit_logs").insert({
    action: "applicant.status.update",
    entity_type: "applicant",
    entity_id: applicantId,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: { status: before },
    after: { status },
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
  // `before !== status` guards against re-emailing when the status didn't
  // actually change (e.g. an admin re-selects the same value).
  if (decisionKind && before !== status && current.email) {
    let emailOutcome: "sent" | "skipped" | "failed";
    try {
      emailOutcome = await sendApplicationDecision(
        current.email,
        current.full_name ?? "",
        decisionKind,
        { entityType: "applicant", entityId: applicantId },
      );
    } catch (emailErr) {
      console.error("[admin] decision email failed (non-fatal):", emailErr);
      emailOutcome = "failed";
    }
    // Recorded AFTER the attempt with the TRUE result — never a pre-claimed
    // "attempted". logAudit never throws, so a logging hiccup can't make the
    // action fail after the email has actually gone out.
    await logAudit({
      action: "applicant.decision_email",
      entityType: "applicant",
      entityId: applicantId,
      actorId: admin.userId,
      actorEmail: admin.email,
      after: { kind: decisionKind, outcome: emailOutcome },
      metadata: { to: current.email },
    });
  }

  // Interview invite — moving a candidate to 'interview_invited' (via the status
  // dropdown) must actually send the booking link. Delegate to the dedicated
  // approveForInterview action, which creates-or-reuses the interviews row,
  // emails the candidate a /book/<id> link, and advances the status. It is
  // idempotent, so re-selecting never duplicates the interview or the email.
  // (The applicants.status raw-update above already set the value; the action's
  // own advance is then a no-op.)
  if (status === "interview_invited" && before !== status && current.email) {
    let inviteOutcome: "sent" | "failed";
    try {
      const res = await approveForInterview(applicantId);
      inviteOutcome = res.ok ? "sent" : "failed";
      if (!res.ok) {
        console.error("[admin] interview invite delegation failed (non-fatal):", res.error);
      }
    } catch (inviteErr) {
      console.error("[admin] interview invite delegation threw (non-fatal):", inviteErr);
      inviteOutcome = "failed";
    }
    await logAudit({
      action: "applicant.interview_invite",
      entityType: "applicant",
      entityId: applicantId,
      actorId: admin.userId,
      actorEmail: admin.email,
      after: { status, outcome: inviteOutcome },
      metadata: { to: current.email },
    });
  }

  // Forward-milestone email — shortlisted / offer / accepted.
  // Best effort; only when the status actually changed to a forward milestone
  // and they have an email. (interview_invited is handled above, with a real
  // booking link, not here.)
  if (
    FORWARD_EMAIL_STATUSES.has(status) &&
    before !== status &&
    current.email
  ) {
    let emailOutcome: "sent" | "skipped" | "failed";
    try {
      emailOutcome = await sendApplicationStatusUpdate(
        current.email,
        current.full_name ?? "",
        status,
        { entityType: "applicant", entityId: applicantId },
      );
    } catch (emailErr) {
      console.error("[admin] status email failed (non-fatal):", emailErr);
      emailOutcome = "failed";
    }
    await logAudit({
      action: "applicant.status_email",
      entityType: "applicant",
      entityId: applicantId,
      actorId: admin.userId,
      actorEmail: admin.email,
      after: { status, outcome: emailOutcome },
      metadata: { to: current.email },
    });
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
