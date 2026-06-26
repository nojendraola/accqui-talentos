"use server";

// Server actions for the Restart London invite campaign
// (/admin/restart-london).
//
// These let an admin send a one-off "restart-london-invite" email to a list of
// imported cold recipients. This is a cross-company cold send, so the safety
// posture is strict and every path is admin-gated.
//
// SAFETY POSTURE:
//   - Admin-gated: requireAdmin() runs FIRST in EVERY action (it throws if the
//     caller is not an admin), before any recipient data is touched or any
//     email leaves the building.
//   - Accept IDs / a single test address only. Recipient addresses for real
//     sends are read server-side via the service-role client, never trusted
//     from the client.
//   - A recipient is only invited when it is valid, not suppressed, and has not
//     already been sent or queued. The eligibility filter lives in the
//     recipients lib (eligibleRecipients), so unsubscribes and invalid rows are
//     auto-excluded from the bulk path.
//   - Bulk sends go through the outbox (enqueueBatch): one paced, individual
//     email per recipient, never one email to many.
//   - Audit writes are best-effort and never throw (see logAudit).

import { requireAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendRestartLondonInvite } from "@/lib/email/resend";
import { enqueueBatch } from "@/lib/email/outbox";
import { logAudit } from "@/lib/audit";
import { siteOrigin } from "@/lib/seo";
import {
  eligibleRecipients,
  recipientCounts,
  type RecipientRow,
} from "@/lib/restart-london/recipients";

/** Human unsubscribe page URL for a recipient (one record, one token). */
function unsubscribeUrlFor(token: string): string {
  return siteOrigin() + "/unsubscribe?token=" + token;
}

/**
 * Mask an address for the dry-run preview: first character of the local part,
 * then "***", then the full domain, e.g. "a***@gmail.com". Safe for a 1-char
 * local part and for a malformed address with no "@".
 */
function maskEmail(email: string): string {
  const value = (email ?? "").trim();
  const at = value.indexOf("@");
  if (at <= 0) {
    // No local part (or no "@"): show one char then mask the rest.
    return (value.slice(0, 1) || "?") + "***";
  }
  const local = value.slice(0, at);
  const domain = value.slice(at); // includes the "@"
  return local.slice(0, 1) + "***" + domain;
}

/**
 * Send a single invite to one imported recipient. Admin-gated. Refuses (without
 * throwing) when the recipient is invalid, suppressed, or already sent/queued,
 * so a double-click or a stale list never re-sends.
 */
export async function sendOne(
  recipientId: string,
): Promise<{ ok: boolean; error?: string }> {
  // Throws if the caller is not an admin (runs before any recipient lookup).
  const ctx = await requireAdmin();
  const admin = supabaseAdmin();

  const { data: row, error } = await admin
    .from("restart_london_recipients")
    .select(
      "id, email, first_name, email_valid, suppressed, send_status, unsubscribe_token",
    )
    .eq("id", recipientId)
    .maybeSingle();

  if (error || !row) {
    return { ok: false, error: "Recipient not found." };
  }
  if (!row.email_valid) {
    return { ok: false, error: "This address is not valid, so it was skipped." };
  }
  if (row.suppressed) {
    return {
      ok: false,
      error: "This address has unsubscribed or is suppressed, so it was skipped.",
    };
  }
  if (row.send_status === "sent" || row.send_status === "queued") {
    return {
      ok: false,
      error:
        row.send_status === "sent"
          ? "Already sent to this recipient."
          : "Already queued for this recipient.",
    };
  }

  const unsubscribeUrl = unsubscribeUrlFor(row.unsubscribe_token);

  try {
    await sendRestartLondonInvite(
      row.email,
      { firstName: row.first_name || "there", unsubscribeUrl },
      { entityType: "restart_london_recipient", entityId: row.id },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }

  // Mark sent so the same row can't be re-sent on a later click.
  await admin
    .from("restart_london_recipients")
    .update({ send_status: "sent", last_sent_at: new Date().toISOString() })
    .eq("id", row.id);

  // Best-effort audit trail. logAudit swallows its own errors and never throws.
  await logAudit({
    action: "restart_london.invite_sent",
    entityType: "restart_london_recipient",
    entityId: row.id,
    actorId: ctx.userId,
    actorEmail: ctx.email,
  });

  return { ok: true };
}

/**
 * Queue invites for every currently-eligible recipient (valid, not suppressed,
 * not already sent/queued; the filter lives in eligibleRecipients). Admin-gated.
 * The whole eligible set is enqueued in ONE outbox batch and the rows are flipped
 * to "queued" so a second call won't double-queue them; the dispatcher sends each
 * individually and paced.
 */
export async function sendBulkEligible(
  opts?: { limit?: number },
): Promise<{ ok: boolean; queued: number; error?: string }> {
  const ctx = await requireAdmin();

  const rows = await eligibleRecipients(opts?.limit);

  // Nothing eligible: skip the outbox and the .in() update (an empty .in() is a
  // footgun) and report a clean zero.
  if (rows.length === 0) {
    return { ok: true, queued: 0 };
  }

  try {
    await enqueueBatch({
      templateKey: "restart-london-invite",
      recipients: rows.map((r) => ({
        to: r.email,
        vars: {
          firstName: r.first_name || "there",
          unsubscribeUrl: unsubscribeUrlFor(r.unsubscribe_token),
        },
        entityType: "restart_london_recipient",
        entityId: r.id,
      })),
      createdBy: ctx.userId,
      delayMinutes: 1,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, queued: 0, error: message };
  }

  // Flip the queued rows so they fall out of eligibility on the next call.
  const admin = supabaseAdmin();
  await admin
    .from("restart_london_recipients")
    .update({ send_status: "queued" })
    .in(
      "id",
      rows.map((r) => r.id),
    );

  await logAudit({
    action: "restart_london.invite_queued",
    entityType: "restart_london_recipient",
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: { queued: rows.length },
  });

  return { ok: true, queued: rows.length };
}

/**
 * Send a single invite to a free-typed test address (e.g. the admin's own
 * inbox) so the template can be previewed end to end. Admin-gated. Uses a
 * placeholder unsubscribe token and never touches any recipient row.
 */
export async function sendTest(
  toEmail: string,
): Promise<{ ok: boolean; error?: string }> {
  await requireAdmin();

  const to = (toEmail ?? "").trim().toLowerCase();
  if (!to) {
    return { ok: false, error: "Enter a test address first." };
  }

  const unsubscribeUrl = siteOrigin() + "/unsubscribe?token=test";

  try {
    await sendRestartLondonInvite(to, { firstName: "there", unsubscribeUrl });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }

  return { ok: true };
}

/**
 * Read-only preview for the admin before a real send: the live counts plus a
 * masked sample of who would receive an invite right now. Admin-gated. Sends
 * nothing and touches no rows.
 */
export async function dryRun(): Promise<{
  counts: Awaited<ReturnType<typeof recipientCounts>>;
  sample: Array<{ firstName: string; emailMasked: string }>;
}> {
  await requireAdmin();

  const [counts, eligible] = await Promise.all([
    recipientCounts(),
    eligibleRecipients(20),
  ]);

  const sample = eligible.map((r: RecipientRow) => ({
    firstName: r.first_name || "there",
    emailMasked: maskEmail(r.email),
  }));

  return { counts, sample };
}
