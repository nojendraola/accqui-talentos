// Server-only email helper. All transactional emails are delivered via Resend
// (we bypass Supabase's default SMTP which is rate-limited and spam-flagged).
//
// Template HTML/text/subject content lives in src/lib/email/templates.ts
// (single source of truth that the admin /admin/email-templates UI reads
// to show every email Accqui sends).
//
// Server-only: this reads RESEND_API_KEY and must never be bundled for the
// browser. It is imported only from server actions, which keeps it
// server-side.

import { Resend } from "resend";
import { type EmailTemplateKey, type RenderedEmail } from "./templates";
import { renderWithOverrides } from "./template-loader";

interface SendOpts {
  /** When true, throw if RESEND_API_KEY is missing. Default: false (warn + no-op). */
  requireKey?: boolean;
}

/** Centralised send. All public senders below call this. */
async function send(
  templateKey: EmailTemplateKey,
  to: string,
  vars: Record<string, unknown>,
  opts: SendOpts = {},
): Promise<RenderedEmail | null> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    if (opts.requireKey) {
      throw new Error("RESEND_API_KEY is not set");
    }
    console.warn(
      `[email] RESEND_API_KEY not set — skipping ${templateKey} email (no-op in dev).`,
    );
    return null;
  }
  // From-address with a friendly display name so Gmail/Outlook show
  // "Accqui" in the inbox sender column instead of just "hello".
  // Format: "Display Name <addr@domain>" per RFC 5322.
  //
  // RESEND_FROM_EMAIL may itself already contain the wrapped format
  // (e.g. "Accqui <hello@mail.accqui.com>") — detect that and pass through.
  // Otherwise we wrap with RESEND_FROM_NAME (defaults to "Accqui").
  const rawFromEmail = process.env.RESEND_FROM_EMAIL || "hello@accqui.com";
  const fromName = process.env.RESEND_FROM_NAME || "Accqui";
  const from = rawFromEmail.includes("<")
    ? rawFromEmail
    : `${fromName} <${rawFromEmail}>`;
  // Loader returns DB-override fields when present, otherwise the code default
  // from templates.ts. This is what makes /admin/email-templates editing work
  // without redeploying. Returns null if the template has been disabled via
  // the admin UI — skip send entirely (still no-throw to keep callers happy).
  const rendered = await renderWithOverrides(templateKey, vars);
  if (!rendered) {
    return null;
  }

  const resend = new Resend(apiKey);
  // Template copy invites replies ("write to hello@accqui.com") but the from
  // address may be a send-only subdomain (e.g. mail.accqui.com) — route
  // replies to the monitored mailbox so they never bounce.
  const { error } = await resend.emails.send({
    from,
    to,
    replyTo: "hello@accqui.com",
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
  });
  if (error) {
    throw new Error(`Resend failed: ${error.message ?? String(error)}`);
  }
  return rendered;
}

// ─── Public senders ───────────────────────────────────────────────────────

/** Confirm to an applicant that we've received their application. Best-effort. */
export async function sendApplicationReceived(
  to: string,
  fullName: string,
): Promise<void> {
  await send("application-received", to, { fullName });
}

/** Invite a shortlisted candidate to book an interview. Best-effort. */
export async function sendInterviewInvite(
  to: string,
  fullName: string,
  bookingUrl: string,
): Promise<void> {
  await send("interview-invite", to, { fullName, bookingUrl });
}

/** Send a sign-in magic link. Critical: throws if not configured. */
export async function sendMagicLink(to: string, linkUrl: string): Promise<void> {
  await send("magic-link", to, { linkUrl }, { requireKey: true });
}

/** Send a password-reset link. Critical: throws if not configured. */
export async function sendPasswordResetLink(
  to: string,
  linkUrl: string,
): Promise<void> {
  await send("password-reset", to, { linkUrl }, { requireKey: true });
}

export interface FeedbackEmailSections {
  strengths: string[];
  improvementAreas: string[];
  suggestedNextSteps: string[];
  /** Absolute URL to the candidate's portal feedback page. */
  portalUrl: string;
}

/** Welcome email with a temporary password — sent right after OTP verification.
 *  Critical (the user needs this to sign in later). */
export async function sendWelcomeTempPassword(
  to: string,
  fullName: string,
  tempPassword: string,
  signInUrl?: string,
): Promise<void> {
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "https://accqui.com";
  await send(
    "welcome-temp-password",
    to,
    {
      fullName,
      tempPassword,
      signInUrl: signInUrl ?? `${origin}/auth/signin`,
    },
    { requireKey: true },
  );
}

/** Send an admin invite to someone. Critical (super-admin-initiated). */
export async function sendAdminInvite(
  to: string,
  inviterName: string,
  acceptUrl: string,
  expiresInDays = 7,
): Promise<void> {
  await send(
    "admin-invite",
    to,
    { inviterName, acceptUrl, expiresInDays },
    { requireKey: true },
  );
}

/** Send a 6-digit OTP code for /join/apply email verification. Critical. */
export async function sendOtpCode(
  to: string,
  code: string,
  expiresMinutes = 10,
): Promise<void> {
  await send(
    "otp-code",
    to,
    { code, expiresMinutes },
    { requireKey: true },
  );
}

/** Welcome a new waitlist member. Best-effort. */
export async function sendWaitlistWelcome(to: string): Promise<void> {
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "https://accqui.com";
  await send("waitlist-welcome", to, { storyUrl: `${origin}/story` });
}

/** Thank a storyteller who left an email with their story. Best-effort. */
export async function sendStoryThanks(to: string): Promise<void> {
  await send("story-thanks", to, {});
}

/** Send the human-decision outcome email when an admin marks an application
 *  rejected (not_selected) or waitlisted. Best-effort. */
export async function sendApplicationDecision(
  to: string,
  fullName: string,
  kind: "not_selected" | "waitlisted",
): Promise<void> {
  const key: EmailTemplateKey =
    kind === "not_selected" ? "application-not-selected" : "application-waitlisted";
  await send(key, to, { fullName });
}

/** Invite someone to the Leeds beta cohort with their one-time accept URL.
 *  Best-effort gating; the calling action treats a thrown send failure as
 *  reason to revoke the half-created invite. */
export async function sendBetaInvite(
  to: string,
  inviteUrl: string,
): Promise<void> {
  await send("beta-invite", to, { inviteUrl });
}

/** Confirm a tenant's move-in record exists and hand them its URL.
 *  Single transactional send. Best-effort. */
export async function sendRecordCreated(
  to: string,
  recordUrl: string,
): Promise<void> {
  await send("record-created", to, { recordUrl });
}

/** Manually triggered feedback request to a beta cohort member. Best-effort. */
export async function sendFeedbackRequest(
  to: string,
  firstName?: string,
): Promise<void> {
  await send("feedback-request", to, { firstName: firstName ?? "" });
}

export interface HeardEditionEmailVars {
  number: number;
  title: string;
  /** Absolute URL to the published edition on /heard. */
  url: string;
}

/** Share a published "What we heard" edition with a storyteller who asked to
 *  hear what we learn. Best-effort gating (like sendWaitlistWelcome) so one
 *  bad address never blocks the rest of the send loop. */
export async function sendHeardEdition(
  to: string,
  vars: HeardEditionEmailVars,
): Promise<void> {
  await send("heard-edition", to, {
    number: vars.number,
    title: vars.title,
    url: vars.url,
  });
}

/**
 * Send admin-APPROVED interview feedback to a candidate.
 *
 * Returns "sent" or "skipped" — the caller MUST distinguish them. A paused
 * template (admin kill-switch) makes send() resolve null without sending;
 * the feedback route previously treated that as success and marked the
 * report sent while the candidate received nothing.
 */
export async function sendCandidateInterviewFeedback(
  to: string,
  fullName: string,
  roleAppliedFor: string,
  sections: FeedbackEmailSections,
): Promise<"sent" | "skipped"> {
  const rendered = await send("candidate-feedback", to, {
    fullName,
    roleAppliedFor,
    strengths: sections.strengths,
    improvementAreas: sections.improvementAreas,
    suggestedNextSteps: sections.suggestedNextSteps,
    portalUrl: sections.portalUrl,
  });
  return rendered ? "sent" : "skipped";
}
