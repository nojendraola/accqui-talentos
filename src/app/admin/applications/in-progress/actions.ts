"use server";

// Server actions for the in-progress applications screen
// (/admin/applications/in-progress).
//
// These let an admin send a warm, calm follow-up to applicants whose
// application is still a draft (in progress) — reassuring them their progress
// is saved and pointing them back to /portal to continue. Nothing here ever
// submits, advances, or mutates the application: it sends one email per
// applicant and nothing else.
//
// SAFETY POSTURE:
//   - Admin-gated: requireAdmin() runs FIRST (it throws if the caller is not
//     an admin), before any applicant data is touched.
//   - Accept IDs only — never email addresses or applicant content from the
//     client. The address is fetched server-side via the service-role client.
//   - Only DRAFT applications with an email on file are eligible. A submitted
//     application is never followed up (draft !== true → "Already submitted").
//   - Bulk sends are individual emails, one recipient each — never CC/BCC and
//     never one email to many. A single failure never aborts the batch.
//   - The audit write is best-effort and can never throw (see logAudit).
//
// "Last follow-up sent" is read elsewhere from email_sends WHERE
// template_key='application-follow-up' AND entity_id = applicantId; the send
// below records that row through the email layer's own logging.

import { requireAdmin, type AdminContext } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendApplicationFollowUp } from "@/lib/email/resend";
import { createResumeUrl } from "@/lib/auth/resumeToken";
import { enqueueBatch } from "@/lib/email/outbox";
import { logAudit } from "@/lib/audit";

/** Fallback if a one-click token can't be minted (e.g. before the
 *  resume_tokens migration is applied): the auth-gated portal, where the
 *  applicant signs in and uses the resume card. Cross-device safe. */
const PORTAL_FALLBACK_URL = "https://accqui.com/portal";

export type FollowUpResult = { applicantId: string; ok: boolean; error?: string };

/**
 * Shared per-applicant logic. Assumes the caller has ALREADY verified admin
 * access (requireAdmin) — never call this without that guard first. Splitting
 * it out lets the bulk path reuse one auth check instead of N.
 */
async function followUpOne(
  ctx: AdminContext,
  applicantId: string,
): Promise<FollowUpResult> {
  const admin = supabaseAdmin();

  const { data: applicant, error } = await admin
    .from("applicants")
    .select("id, full_name, email, draft")
    .eq("id", applicantId)
    .maybeSingle();

  if (error || !applicant) {
    return { applicantId, ok: false, error: "Applicant not found" };
  }
  // Never follow up a finished application — only ones still in progress.
  if (applicant.draft !== true) {
    return { applicantId, ok: false, error: "Already submitted" };
  }
  const email = (applicant.email ?? "").trim();
  if (!email) {
    return { applicantId, ok: false, error: "No email on file" };
  }

  const firstName = (applicant.full_name ?? "").trim().split(/\s+/)[0] || "there";

  // One-click resume link: a token validated server-side at
  // /join/apply/resume. Falls back to the auth-gated portal if it can't be
  // minted (so a follow-up email is never blocked).
  const resumeUrl = (await createResumeUrl(applicantId)) ?? PORTAL_FALLBACK_URL;

  try {
    await sendApplicationFollowUp(email, firstName, resumeUrl, {
      entityType: "applicant",
      entityId: applicantId,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { applicantId, ok: false, error: message };
  }

  // Best-effort audit trail — logAudit swallows its own errors and never throws.
  await logAudit({
    action: "applicant.followup_sent",
    entityType: "applicant",
    entityId: applicantId,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    applicantId,
  });

  return { applicantId, ok: true };
}

/** Send a single in-progress follow-up email. Admin-gated. */
export async function sendFollowUpEmail(
  applicantId: string,
): Promise<FollowUpResult> {
  // Throws if the caller is not an admin — runs before any applicant lookup.
  const ctx = await requireAdmin();
  return followUpOne(ctx, applicantId);
}

/**
 * Send follow-ups to several in-progress applicants — one individual email per
 * recipient. Auth is checked ONCE up front. Individual failures are collected
 * and returned; the batch never throws as a whole, so one bad row never blocks
 * the rest.
 */
export async function sendBulkFollowUpEmails(
  applicantIds: string[],
): Promise<FollowUpResult[]> {
  const ctx = await requireAdmin();
  const admin = supabaseAdmin();

  // One read for the whole selection.
  const { data: applicants } = await admin
    .from("applicants")
    .select("id, full_name, email, draft")
    .in("id", applicantIds);
  const byId = new Map((applicants ?? []).map((a) => [a.id, a]));

  // Build the eligible recipients (mint one resume token each) and record a
  // per-id result. ok = "queued" here — the outbox dispatcher does the actual
  // send. Skipped rows (not found / submitted / no email) are marked failed.
  const recipients: Array<{
    to: string;
    vars: Record<string, unknown>;
    entityType: string;
    entityId: string;
  }> = [];
  const results: FollowUpResult[] = [];

  for (const applicantId of applicantIds) {
    const a = byId.get(applicantId);
    if (!a) {
      results.push({ applicantId, ok: false, error: "Applicant not found" });
      continue;
    }
    if (a.draft !== true) {
      results.push({ applicantId, ok: false, error: "Already submitted" });
      continue;
    }
    const email = (a.email ?? "").trim();
    if (!email) {
      results.push({ applicantId, ok: false, error: "No email on file" });
      continue;
    }
    const firstName = (a.full_name ?? "").trim().split(/\s+/)[0] || "there";
    const resumeUrl = (await createResumeUrl(applicantId)) ?? PORTAL_FALLBACK_URL;
    recipients.push({
      to: email,
      vars: { firstName, resumeUrl },
      entityType: "applicant",
      entityId: applicantId,
    });
    results.push({ applicantId, ok: true });
  }

  // Queue the whole eligible set in ONE outbox batch. The scheduled dispatcher
  // sends them individually + paced (every ~5 min), so a large selection can
  // never time out the request the way the old synchronous loop did — which
  // looked like "0 sent, N failed" even while emails were going out.
  if (recipients.length > 0) {
    try {
      await enqueueBatch({
        templateKey: "application-follow-up",
        recipients,
        createdBy: ctx.userId,
        delayMinutes: 1,
      });
      await logAudit({
        action: "applicant.followup_queued",
        entityType: "applicant",
        actorId: ctx.userId,
        actorEmail: ctx.email,
        metadata: { queued: recipients.length },
      });
    } catch (err) {
      // If queueing itself fails, surface it on the eligible rows so the admin
      // isn't told they were queued when they weren't.
      const message = err instanceof Error ? err.message : String(err);
      return results.map((r) => (r.ok ? { applicantId: r.applicantId, ok: false, error: message } : r));
    }
  }

  return results;
}
