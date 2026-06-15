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

  const results: FollowUpResult[] = [];
  for (const applicantId of applicantIds) {
    try {
      results.push(await followUpOne(ctx, applicantId));
    } catch (err) {
      // followUpOne is already total (it catches send failures), but guard the
      // loop anyway so an unexpected throw on one id can never abort the batch.
      const message = err instanceof Error ? err.message : String(err);
      results.push({ applicantId, ok: false, error: message });
    }
  }
  return results;
}
