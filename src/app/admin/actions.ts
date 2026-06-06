"use server";

// Admin server actions. Every action re-verifies the caller is an admin via
// the session client before doing anything privileged — the layout guard is
// not enough on its own, since server actions are independently callable
// endpoints. We use supabaseAdmin() for the writes (RLS bypass) only after
// that check passes.
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isApplicationStatus, type ApplicationStatus } from "@/lib/admin/status";
import { createNotification } from "@/lib/notifications";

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

type AdminContext = {
  userId: string;
  email: string;
};

// Throws unless the current session belongs to an admin / super_admin.
async function requireAdmin(): Promise<AdminContext> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, email")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    throw new Error("Not authorised");
  }

  return { userId: user.id, email: profile.email };
}

export async function updateApplicantStatus(
  applicantId: string,
  status: string,
): Promise<{ ok: true; status: ApplicationStatus }> {
  const admin = await requireAdmin();

  if (!isApplicationStatus(status)) {
    throw new Error(`Invalid status: ${status}`);
  }

  const db = supabaseAdmin();

  // Read the current value for the audit trail (+ email to notify).
  const { data: current, error: readErr } = await db
    .from("applicants")
    .select("status, email")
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

  // Audit log — best effort; never block the status update on logging.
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
