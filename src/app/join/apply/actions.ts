"use server";

// Server actions for the final application submit.
//
// The client (Step 6) collects consents + the GDPR checkbox, autosaves
// everything to `candidate_answers` / `applicants`, then calls
// submitApplication(applicantId). This runs server-side with the service-role
// client (supabaseAdmin) because the public application flow is anonymous —
// there's no authed session to satisfy RLS, and the orchestrator gates this
// path. See BUILD_CONTRACT.md (anonymous draft flow note).

import { after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { RETENTION_POLICY } from "@/lib/constants/uploads";
import { sendApplicationReceived } from "@/lib/email/resend";
import { ensurePortalAccess } from "@/lib/auth/portalAccess";
import { runAiReview } from "@/lib/ai/run-review";
import { isTalentAiConfigured } from "@/lib/ai/provider";
import { logAudit } from "@/lib/audit";

/** Months from now as an ISO date string (YYYY-MM-DD). */
function dateMonthsFromNow(months: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function submitApplication(
  applicantId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!applicantId) {
    return { ok: false, error: "Missing applicant id." };
  }
  if (!UUID_RE.test(applicantId)) {
    return { ok: false, error: "Invalid application id." };
  }

  const supabase = supabaseAdmin();

  try {
    // ---- Load the applicant + all of their answers -------------------
    const { data: applicant, error: applicantError } = await supabase
      .from("applicants")
      .select("id, email, full_name, draft")
      .eq("id", applicantId)
      .maybeSingle();

    if (applicantError) throw applicantError;
    if (!applicant) {
      return { ok: false, error: "We couldn't find that application." };
    }
    // Submitting is a one-way door: a non-draft row is already decided (or
    // in review) and re-promoting it would reset its status to "new" and
    // re-fire side-effects. Reject instead of silently re-submitting.
    if (!applicant.draft) {
      return {
        ok: false,
        error: "This application has already been submitted.",
      };
    }

    const { data: answerRows, error: answersError } = await supabase
      .from("candidate_answers")
      .select("question_key, answer")
      .eq("applicant_id", applicantId);

    if (answersError) throw answersError;

    // Flatten into a key -> answer map for easy lookup.
    const answers: Record<string, string> = {};
    for (const row of answerRows ?? []) {
      answers[row.question_key] = row.answer ?? "";
    }

    // Server-side consent backstop. The wizard gates this client-side, but
    // the UUID is the only capability an anonymous caller needs — never
    // promote a row whose stored answers don't carry the explicit GDPR yes.
    if (answers["gdpr_agreed"] !== "yes") {
      return {
        ok: false,
        error:
          "We can't submit without your agreement to the privacy notice. Please tick the consent box on the final step.",
      };
    }

    // The standalone "stay involved" consents screen was removed: research /
    // community / beta are now covered by agreeing to the privacy policy + T&C.
    // We've already returned above unless gdpr_agreed === "yes", so reaching here
    // means the applicant agreed — grant all three. (Honour an explicit stored
    // "yes" too, for any older draft that still carried the answers.)
    const consentResearch = true;
    const consentCommunity = true;
    const consentBeta = true;

    const now = new Date().toISOString();
    // Default retention is the rejected policy (12 months); the admin pipeline
    // extends it for waitlisted/accepted applicants later.
    const dataRetentionUntil = dateMonthsFromNow(
      RETENTION_POLICY.rejected_months,
    );

    // ---- Promote the draft to a submitted application ----------------
    // NOTE: the generated types in src/lib/supabase/types.ts are stale and do
    // not yet include `gdpr_consent_at` / `data_retention_until` (the live
    // schema does — see BUILD_CONTRACT.md). We build the patch as the table's
    // Update type and widen via a typed extra-fields object so strict TS is
    // happy until the types are regenerated.
    type ApplicantUpdate = Database["public"]["Tables"]["applicants"]["Update"];
    const applicantPatch: ApplicantUpdate & {
      gdpr_consent_at: string;
      data_retention_until: string;
    } = {
      draft: false,
      submitted_at: now,
      status: "new",
      consent_research: consentResearch,
      consent_community: consentCommunity,
      consent_beta: consentBeta,
      gdpr_consent_at: now,
      data_retention_until: dataRetentionUntil,
    };

    // Compare-and-set on draft=true: under READ COMMITTED two concurrent
    // submits serialize on the row lock and the loser matches zero rows —
    // closing the double-click race that produced duplicate research rows,
    // audit entries, and confirmation emails. The line-100 read guard alone
    // is TOCTOU; this is the authoritative gate.
    const { data: promoted, error: updateError } = await supabase
      .from("applicants")
      .update(applicantPatch)
      .eq("id", applicantId)
      .eq("draft", true)
      .select("id");

    if (updateError) {
      // 23505 = unique violation on applicants_email_unique: this email already
      // has a SUBMITTED application. The applicant is already on file, so a
      // duplicate submit is treated as a graceful success (the client routes to
      // the "It's sent" page) rather than surfacing a raw database error. The
      // duplicate draft simply stays a draft; the original submission stands.
      // Anything else still bubbles up exactly as before.
      if (updateError.code === "23505") {
        return { ok: true };
      }
      throw updateError;
    }
    if (!promoted || promoted.length === 0) {
      return { ok: false, error: "This application has already been submitted." };
    }

    // The applicants row is now promoted (draft=false). Everything below
    // is BEST-EFFORT post-commit work — schema drift on these side-effects
    // must NOT block the success path or strand the wizard on a spinner.
    // The user has already submitted; we log + carry on.

    // ---- Beta testers: opt-in upsert ---------------------------------
    if (consentBeta) {
      type BetaInsert = Database["public"]["Tables"]["beta_testers"]["Insert"];
      const betaRow: BetaInsert = {
        email: applicant.email,
        full_name: applicant.full_name,
        level: "bronze",
      };
      // Ignore the conflict if they're already a beta tester (email is unique).
      const { error: betaError } = await supabase
        .from("beta_testers")
        .upsert(betaRow, { onConflict: "email", ignoreDuplicates: true });
      if (betaError) {
        console.error("[submit] beta_testers upsert failed (non-fatal):", betaError.message);
      }
    }

    // ---- Audit log ---------------------------------------------------
    type AuditInsert = Database["public"]["Tables"]["audit_logs"]["Insert"];
    const auditRow: AuditInsert = {
      action: "applicant.submitted",
      entity_type: "applicant",
      entity_id: applicantId,
      actor_email: applicant.email,
    };
    const { error: auditError } = await supabase
      .from("audit_logs")
      .insert(auditRow);
    if (auditError) {
      console.error("[submit] audit_logs insert failed (non-fatal):", auditError.message);
    }

    // ---- Confirmation email (best-effort) ----------------------------
    // Never let an email failure fail the submission — the data is already
    // committed by this point.
    try {
      await sendApplicationReceived(applicant.email, applicant.full_name, {
        entityType: "applicant",
        entityId: applicantId,
      });
    } catch (emailErr) {
      console.error("[submit] confirmation email failed:", emailErr);
    }

    // ---- Portal access (best-effort) ---------------------------------
    // Email the applicant working sign-in credentials so they can log in and
    // track their application. Creates the account if needed, or resets the
    // temp password for an account that has never signed in — never clobbers a
    // password the applicant chose. Never fails the submission.
    try {
      await ensurePortalAccess(applicant.email, applicant.full_name, {
        entityType: "applicant",
        entityId: applicantId,
      });
    } catch (accessErr) {
      console.error("[submit] portal access provisioning failed:", accessErr);
    }

    // ---- Auto AI review (best-effort, dark-deploy gated) --------------
    // Runs the same pipeline as the admin "Run AI review" button, but only
    // when AUTO_AI_ENABLED === "true" AND a key is configured. Scheduled
    // with after() from next/server (stable since 15.1): the callback runs
    // once the response has been sent, so it can never block or fail the
    // submission. Serverless caveat: after() relies on the host runtime's
    // waitUntil — Netlify's Next adapter provides it, but if a runtime
    // drops the invocation early the review simply doesn't happen and the
    // applicant stays 'new' (visibly unreviewed in admin; the manual button
    // is the retry). AI never decides — it only scores; founder decisions
    // remain founder decisions.
    if (
      process.env.AUTO_AI_ENABLED === "true" &&
      isTalentAiConfigured()
    ) {
      after(() =>
        runAutoAiReview(applicantId).catch((err) => {
          // runAutoAiReview already catches everything; this is belt-and-
          // braces so nothing can ever propagate out of the after() callback.
          console.error("[submit] auto AI review wrapper failed:", err);
        }),
      );
    }

    return { ok: true };
  } catch (err) {
    console.error("[submit] submitApplication failed:", err);
    const message =
      err instanceof Error ? err.message : "Something went wrong on our end.";
    return { ok: false, error: message };
  }
}

// ---------------------------------------------------------------------
// Auto AI review runner (not exported — "use server" files may only export
// async server actions, and this must never be callable from the client).
//
// Failure contract: runAiReview only advances status AFTER the score row is
// saved, so any failure here leaves the applicant in status 'new' — visibly
// unreviewed in the admin pipeline, where "Run AI review" is the retry. We
// record the failure as an ai.review.auto_failed audit row so nothing is
// silently skipped; logAudit itself never throws.
// ---------------------------------------------------------------------
async function runAutoAiReview(applicantId: string): Promise<void> {
  try {
    const result = await runAiReview(applicantId, "auto");
    if (!result.ok) {
      console.error(
        `[submit] auto AI review failed for ${applicantId}:`,
        result.error,
      );
      await logAudit({
        action: "ai.review.auto_failed",
        entityType: "applicant",
        entityId: applicantId,
        applicantId,
        metadata: { trigger: "auto", error: result.error ?? "Unknown error" },
      });
    }
  } catch (err) {
    // runAiReview returns errors rather than throwing, but guard anyway —
    // an unexpected throw must still leave an audit trail.
    console.error(`[submit] auto AI review threw for ${applicantId}:`, err);
    await logAudit({
      action: "ai.review.auto_failed",
      entityType: "applicant",
      entityId: applicantId,
      applicantId,
      metadata: {
        trigger: "auto",
        error: err instanceof Error ? err.message : String(err),
      },
    });
  }
}
