"use server";

// Admin actions for the waitlist dashboard. Every action re-checks the admin
// session (the reads and writes use the service role, so the /admin layout is
// not enough on its own) and writes an audit row via logAudit.
//
// Writes are deliberately narrow: the only column an admin can change is
// instagram_verification_status, and only on a row that has a handle (the
// 0039 coherence CHECK refuses a status without one). The welcome email can
// be sent to one member, or to everyone who has never had one; both respect
// the suppression list and log the true outcome through the normal send path.
import { revalidatePath } from "next/cache";
import { logAudit } from "@/lib/audit";
import { requireAdmin, requireSuperAdmin } from "@/lib/admin/guards";
import { sendWaitlistWelcome } from "@/lib/email/resend";
import { isSuppressed } from "@/lib/email/suppression";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { messagingRepository } from "@/lib/messaging";

export type VerificationStatus = "pending" | "verified" | "rejected";
const STATUSES: readonly VerificationStatus[] = ["pending", "verified", "rejected"];

export type ActionResult = { ok: true; message: string } | { ok: false; message: string };

const WELCOME_KEY = "waitlist-welcome";
// Resend's default rate limit is a couple of requests per second; a short
// pause between bulk sends keeps a 40-address run well inside it.
const BULK_PAUSE_MS = 600;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function setInstagramVerification(
  id: string,
  status: VerificationStatus,
): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!STATUSES.includes(status)) return { ok: false, message: "Unknown status." };
  if (!id) return { ok: false, message: "Missing entry id." };

  const db = supabaseAdmin();
  const { data: row, error } = await db
    .from("waitlist")
    .select("id, instagram_handle, instagram_verification_status")
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, message: "Could not read that entry." };
  if (!row) return { ok: false, message: "Entry not found." };
  if (!row.instagram_handle) {
    return { ok: false, message: "This member did not enter the giveaway, so there is no follow to check." };
  }
  if (row.instagram_verification_status === status) {
    return { ok: true, message: `Already ${status}.` };
  }

  const { error: updErr } = await db
    .from("waitlist")
    .update({ instagram_verification_status: status })
    .eq("id", id);
  if (updErr) return { ok: false, message: "Could not save the status." };

  await logAudit({
    action: "waitlist.instagram_verification",
    entityType: "waitlist",
    entityId: id,
    actorId: admin.userId,
    actorEmail: admin.email,
    before: { instagram_verification_status: row.instagram_verification_status },
    after: { instagram_verification_status: status },
  });
  revalidatePath("/admin/waitlist");
  return { ok: true, message: `Marked ${status}.` };
}

type MemberRow = {
  id: string;
  email: string;
  full_name: string | null;
  instagram_handle: string | null;
};

/** Sends the welcome to one member. Never throws; the outcome is the message. */
async function welcomeOne(row: MemberRow): Promise<{ status: "sent" | "skipped" | "suppressed" | "failed" }> {
  if (await isSuppressed(row.email)) return { status: "suppressed" };
  try {
    const sent = await sendWaitlistWelcome(
      row.email,
      {
        fullName: row.full_name,
        giveaway: row.instagram_handle !== null,
        instagramHandle: row.instagram_handle,
      },
      { entityType: "waitlist", entityId: row.id },
    );
    return { status: sent ? "sent" : "skipped" };
  } catch {
    return { status: "failed" };
  }
}

export async function sendWelcomeToMember(id: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!id) return { ok: false, message: "Missing entry id." };

  const db = supabaseAdmin();
  const { data: row, error } = await db
    .from("waitlist")
    .select("id, email, full_name, instagram_handle")
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, message: "Could not read that entry." };
  if (!row) return { ok: false, message: "Entry not found." };

  const outcome = await welcomeOne(row);
  await logAudit({
    action: "waitlist.welcome_email",
    entityType: "waitlist",
    entityId: id,
    actorId: admin.userId,
    actorEmail: admin.email,
    metadata: { outcome: outcome.status },
  });
  revalidatePath("/admin/waitlist");

  switch (outcome.status) {
    case "sent":
      return { ok: true, message: "Welcome email sent." };
    case "suppressed":
      return { ok: false, message: "This address is on the suppression list, so nothing was sent." };
    case "skipped":
      return { ok: false, message: "Not sent: the template is paused or the email key is missing. See Email health." };
    default:
      return { ok: false, message: "The email provider refused the send. See Email health." };
  }
}

/** Sends the welcome to every member who has never had one delivered.
 *  Founder / super admin only: this is a bulk send to real people. */
export async function sendWelcomeToUnsent(): Promise<ActionResult> {
  const admin = await requireSuperAdmin();
  const db = supabaseAdmin();

  const [membersRes, sendsResult] = await Promise.all([
    db.from("waitlist").select("id, email, full_name, instagram_handle").order("created_at", { ascending: true }).limit(5000),
    messagingRepository().listSendRecords({
      templateKey: WELCOME_KEY,
      statuses: ["sent"],
      limit: 20000,
    }).then((data) => ({ data, error: null })).catch((error) => ({ data: null, error })),
  ]);
  if (membersRes.error || sendsResult.error) {
    return { ok: false, message: "Could not read the waitlist or the send log, so nothing was sent." };
  }
  const already = new Set((sendsResult.data ?? []).map((row) => row.toEmail.toLowerCase()));
  const targets = (membersRes.data ?? []).filter((r) => !already.has(r.email.toLowerCase()));

  const tally = { sent: 0, skipped: 0, suppressed: 0, failed: 0 };
  for (const [i, row] of targets.entries()) {
    if (i > 0) await sleep(BULK_PAUSE_MS);
    const outcome = await welcomeOne(row);
    tally[outcome.status] += 1;
    // Stop on the first "skipped": a paused template or missing key would
    // skip every remaining address the same way.
    if (outcome.status === "skipped") break;
  }

  await logAudit({
    action: "waitlist.welcome_email_bulk",
    entityType: "waitlist",
    actorId: admin.userId,
    actorEmail: admin.email,
    metadata: { targeted: targets.length, ...tally },
  });
  revalidatePath("/admin/waitlist");

  if (targets.length === 0) return { ok: true, message: "Everyone on the list has already had a welcome email." };
  const parts = [`Sent ${tally.sent} of ${targets.length}.`];
  if (tally.suppressed) parts.push(`${tally.suppressed} suppressed.`);
  if (tally.failed) parts.push(`${tally.failed} failed.`);
  if (tally.skipped) parts.push("Stopped: the template is paused or the email key is missing.");
  return { ok: tally.failed === 0 && tally.skipped === 0, message: parts.join(" ") };
}

function csvCell(value: string | null | undefined): string {
  const v = value ?? "";
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** The whole waitlist as CSV text. The browser turns it into a download. */
export async function exportWaitlistCsv(): Promise<{ ok: true; csv: string; rows: number } | { ok: false; message: string }> {
  const admin = await requireAdmin();
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("waitlist")
    .select("created_at, full_name, email, postcode, address, city, instagram_handle, instagram_verification_status, source, referrer")
    .order("created_at", { ascending: false })
    .limit(5000);
  if (error) return { ok: false, message: "Could not read the waitlist." };

  const header = ["joined_at", "full_name", "email", "postcode", "address", "city", "instagram_handle", "instagram_verification_status", "source", "referrer"];
  const lines = [header.join(",")];
  for (const r of data ?? []) {
    lines.push(
      [r.created_at, r.full_name, r.email, r.postcode, r.address, r.city, r.instagram_handle, r.instagram_verification_status, r.source, r.referrer]
        .map(csvCell)
        .join(","),
    );
  }
  await logAudit({
    action: "waitlist.export",
    entityType: "waitlist",
    actorId: admin.userId,
    actorEmail: admin.email,
    metadata: { rows: data?.length ?? 0 },
  });
  return { ok: true, csv: lines.join("\r\n"), rows: data?.length ?? 0 };
}
