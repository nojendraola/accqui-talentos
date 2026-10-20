// Server-only email helper. All transactional emails are delivered via Resend
// (we bypass Supabase's default SMTP which is rate-limited and spam-flagged).
//
// Template HTML/text/subject content lives in src/lib/email/templates.ts
// (single source of truth that the admin /admin/email-templates UI reads
// to show every email Accqui sends).
//
// SEND-LOG TRUTH LAYER: every attempt — success, failure or skip — is
// recorded in the email_sends table AFTER the provider attempt with its true
// outcome, never before. Logging is best-effort and must never throw or
// change the send result.
//
// Server-only: this reads RESEND_API_KEY and must never be bundled for the
// browser. It is imported only from server actions, which keeps it
// server-side.

import { Resend } from "resend";
import { messagingRepository } from "@/lib/messaging";
import { EMAIL_TEMPLATES, type EmailTemplateKey, type RenderedEmail } from "./templates";
import { renderWithOverrides } from "./template-loader";
import { INSTAGRAM_ACCOUNT } from "@/lib/waitlist/giveaway";
import { checkMarketingDispatch, type MarketingDispatchDecision } from "@/lib/messaging/marketing-dispatch";
import { REWARDS_PROMOTIONAL_TEMPLATE_KEY, REWARDS_PROMOTIONAL_FROM, REWARDS_PROMOTIONAL_REPLY_TO,
  reviewedRewardsPromotion, requireRewardsCampaignConfiguration, rewardsPromotionHeaders, RewardsCampaignPolicyError,
  type RewardsCampaignPolicyCode } from "./rewards-promotional-template";

export type SendableEmailTemplateKey = EmailTemplateKey | typeof REWARDS_PROMOTIONAL_TEMPLATE_KEY;
export type TerminalEmailRefusal = { outcome: "refused"; code:
  Extract<MarketingDispatchDecision, { allowed: false }>["code"] | RewardsCampaignPolicyCode };
export type TemplateSendOutcome = "sent" | "failed" | "skipped" | TerminalEmailRefusal;

/** Optional entity context recorded on the email_sends row so a send can be
 *  traced back to the applicant/interview/etc. it relates to. */
export interface SendContext {
  /** Exact durable row for inner dispatch checks; never an authorization grant. */
  outboxId?: string;
  entityType?: string;
  entityId?: string;
  /** Stable provider key for a durable business transition. */
  idempotencyKey?: string;
  /** Inline/ordinary files already produced by a trusted server route. */
  attachments?: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
    contentId?: string;
  }>;
}

interface SendOpts extends SendContext {
  /** When true, throw if RESEND_API_KEY is missing. Default: false (warn + no-op). */
  requireKey?: boolean;
}

type SendLogStatus = "sent" | "failed" | "skipped_disabled" | "skipped_no_key";

// One retry for existing non-reminder sends, after a short pause. Transient Resend
// hiccups (rate-limit blips, network wobbles) usually clear immediately;
// anything that fails twice is logged as failed and surfaced to the caller.
// Return reminders never retry uncertainty automatically; reconciliation is required.
const RETRY_DELAY_MS = 2_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Record the TRUE outcome of a send in email_sends. Called AFTER the provider
 * attempt (or after the decision to skip) — never before — so a row never
 * claims an outcome that hasn't happened. Best-effort: failures here are
 * reported to the console and must never throw or affect the send result.
 * Deliberately does NOT store template vars (they can contain OTP codes and
 * temporary passwords).
 */
async function logEmailSend(entry: {
  templateKey: string;
  to: string;
  status: SendLogStatus;
  error?: string | null;
  resendId?: string | null;
  context?: SendContext;
}): Promise<void> {
  try {
    await messagingRepository().recordSend({
      templateKey: entry.templateKey,
      toEmail: entry.to,
      status: entry.status,
      error: entry.error ?? null,
      providerMessageId: entry.resendId ?? null,
      entityType: entry.context?.entityType ?? null,
      entityId: entry.context?.entityId ?? null,
    });
  } catch (err) {
    console.error("[email] email_sends logging failed (non-fatal):", err);
  }
}

type CoreOutcome =
  | { kind: "sent"; rendered: RenderedEmail; providerMessageId: string | null }
  | { kind: "skipped_no_key" }
  | { kind: "skipped_disabled" }
  | { kind: "refused"; code: TerminalEmailRefusal["code"]; error: Error }
  | { kind: "failed"; error: Error };

/**
 * The single choke point: render (with admin overrides), attempt delivery
 * (one retry on provider failure), then log the true outcome to email_sends.
 * send(), sendByTemplateKey() and sendTemplateWithResult() wrap this — do not
 * add a path that BYPASSES it. The rule is about the choke point, not the
 * count: every wrapper must still render with overrides, respect a disabled
 * template, retain existing non-reminder retries, and log the true outcome.
 */
async function sendCore(
  templateKey: SendableEmailTemplateKey,
  to: string,
  vars: Record<string, unknown>,
  context: SendContext,
): Promise<CoreOutcome> {
  // Website archive: stop this template before auth, repositories, logs or providers.
  if (templateKey === "events-tickets") return { kind: "skipped_disabled" };
  async function refusedMarketing(): Promise<CoreOutcome | null> {
    let code: TerminalEmailRefusal["code"];
    try {
      const decision = await checkMarketingDispatch({
        id: context.outboxId ?? "direct-send", templateKey, toEmail: to, vars,
        entityType: context.entityType ?? null, entityId: context.entityId ?? null, attempts: 0,
      });
      if (decision.allowed) return null;
      code = decision.code;
    } catch {
      // No SDK/SQL/callback details escape a direct sender wrapper.
      code = "marketing_configuration_unavailable";
    }
    await logEmailSend({ templateKey, to, status: "failed", error: code, context });
    return { kind: "refused", code, error: new Error("Email delivery is not permitted.") };
  }
  const campaign = templateKey === REWARDS_PROMOTIONAL_TEMPLATE_KEY;
  // This marker only RESTRICTS retries. Current SQL/source/consent checks still
  // authorize each attempt; the queue payload cannot grant permission.
  const reminder = campaign && Object.hasOwn(vars, "returnReminderKey");
  async function uncertainReminder(): Promise<CoreOutcome> {
    const code = "reminder_reconciliation_required" as const;
    await logEmailSend({ templateKey, to, status: "failed", error: code, context });
    return { kind: "refused", code, error: new Error("Email delivery requires reconciliation.") };
  }
  async function campaignRender() {
    return reviewedRewardsPromotion({ vars, to, env: process.env, sending: true,
      readOverride: () => messagingRepository().getTemplateOverride(REWARDS_PROMOTIONAL_TEMPLATE_KEY) });
  }
  async function campaignRefusal(error: unknown): Promise<CoreOutcome> {
    const code = error instanceof RewardsCampaignPolicyError ? error.code : "campaign_template_unavailable";
    await logEmailSend({ templateKey, to, status: "failed", error: code, context });
    return { kind: "refused", code, error: new Error("Email delivery is not permitted.") };
  }
  let campaignRendered: RenderedEmail | undefined;
  if (campaign) {
    try { campaignRendered = (await campaignRender()).rendered; }
    catch (error) { return campaignRefusal(error); }
  }
  // Every wrapper, including inline sends, uses the same authority as outbox.
  const initialRefusal = await refusedMarketing();
  if (initialRefusal) return initialRefusal;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn(
      `[email] RESEND_API_KEY not set — skipping ${templateKey} email (no-op in dev).`,
    );
    await logEmailSend({ templateKey, to, status: "skipped_no_key", context });
    return { kind: "skipped_no_key" };
  }
  // From-address with a friendly display name so Gmail/Outlook show
  // "Accqui" in the inbox sender column instead of just "hello".
  // Format: "Display Name <addr@domain>" per RFC 5322.
  //
  // RESEND_FROM_EMAIL may itself already contain the wrapped format
  // (e.g. "Accqui <hello@mail.accqui.com>") — detect that and pass through.
  // Otherwise we wrap with RESEND_FROM_NAME (defaults to "Accqui").
  // A template may override the display name and/or the sending address (e.g.
  // "Team Accqui <hello@mail.accqui.com>" for the Restart London campaign);
  // otherwise fall back to the global defaults. Reply-to stays on the monitored
  // mailbox (set in the payload below) so replies never hit a send-only domain.
  const tpl = campaign ? undefined : EMAIL_TEMPLATES[templateKey as EmailTemplateKey];
  const rawFromEmail =
    (campaign ? REWARDS_PROMOTIONAL_FROM : tpl?.fromEmail) || process.env.RESEND_FROM_EMAIL || "hello@accqui.com";
  const fromName = tpl?.fromName || process.env.RESEND_FROM_NAME || "Accqui";
  const from = rawFromEmail.includes("<")
    ? rawFromEmail
    : `${fromName} <${rawFromEmail}>`;
  // Loader returns DB-override fields when present, otherwise the code default
  // from templates.ts. This is what makes /admin/email-templates editing work
  // without redeploying. Returns null if the template has been disabled via
  // the admin UI — skip send entirely (still no-throw to keep callers happy).
  const rendered = campaignRendered ?? await renderWithOverrides(templateKey as EmailTemplateKey, vars);
  if (!rendered) {
    await logEmailSend({ templateKey, to, status: "skipped_disabled", context });
    return { kind: "skipped_disabled" };
  }

  const resend = new Resend(apiKey);
  // List-Unsubscribe headers: only for templates that pass an unsubscribeUrl
  // var (e.g. restart-london-invite). Gmail/Outlook surface a native
  // unsubscribe affordance, and one-click POST hits /api/unsubscribe. The
  // human page var is /unsubscribe; the header POST URL swaps that first path
  // segment for /api/unsubscribe. Fully backward compatible: no var, no
  // headers, every other template's payload is unchanged.
  const unsubscribeUrl =
    typeof vars.unsubscribeUrl === "string" ? vars.unsubscribeUrl : "";
  const unsubHeaders: Record<string, string> | undefined = campaign ? rewardsPromotionHeaders(unsubscribeUrl) : unsubscribeUrl
    ? {
        "List-Unsubscribe": `<${unsubscribeUrl.replace(
          "/unsubscribe",
          "/api/unsubscribe",
        )}>, <mailto:hello@accqui.com?subject=unsubscribe>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      }
    : undefined;
  // The from address may be a send-only subdomain (e.g. mail.accqui.com), so
  // replies are routed to a monitored mailbox and never bounce. Which mailbox
  // is the template's to choose: most invite replies to hello@accqui.com and
  // take the default, while a template whose copy names a different address
  // (events-tickets says "email support@accqui.com") sets `replyTo` so a reply
  // reaches the address the reader was actually given.
  const payload = {
    from,
    to,
    replyTo: (campaign ? REWARDS_PROMOTIONAL_REPLY_TO : tpl?.replyTo) || "hello@accqui.com",
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    ...(context.attachments?.length ? { attachments: context.attachments } : {}),
    ...(unsubHeaders ? { headers: unsubHeaders } : {}),
  };

  let lastError: Error = new Error("Resend failed: unknown error");
  for (let attempt = 0; attempt < (reminder ? 1 : 2); attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAY_MS);
    // Rendering and retry delays may outlive a grant or an unsubscribe. Never
    // reuse a previous positive permission for the next provider attempt.
    if (campaign) {
      try {
        const current = (await campaignRender()).rendered;
        if (JSON.stringify(current) !== JSON.stringify(rendered)) throw new RewardsCampaignPolicyError("campaign_template_unreviewed");
      } catch (error) { return campaignRefusal(error); }
    }
    const currentRefusal = await refusedMarketing();
    if (currentRefusal) return currentRefusal;
    if (campaign) {
      try {
        requireRewardsCampaignConfiguration(process.env, true);
        if (process.env.REWARDS_CAMPAIGN_TEMPLATE_SHA256 !== vars.templateDigest) throw new RewardsCampaignPolicyError("campaign_template_unreviewed");
      } catch (error) { return campaignRefusal(error); }
    }
    try {
      const { data, error } = await resend.emails.send(
        payload,
        context.idempotencyKey
          ? { idempotencyKey: context.idempotencyKey }
          : undefined,
      );
      if (error) {
        if (reminder) return uncertainReminder();
        lastError = new Error(`Resend failed: ${error.message ?? String(error)}`);
        continue;
      }
      if (reminder && (typeof data?.id !== "string" || !data.id.trim())) return uncertainReminder();
      // Logged AFTER the provider accepted the message — with its Resend id
      // so deliveries can be cross-checked in the Resend dashboard.
      await logEmailSend({
        templateKey,
        to,
        status: "sent",
        resendId: data?.id ?? null,
        context,
      });
      // The provider's own id for the message. Returned, not just logged, so a
      // caller can record WHICH message was accepted and match a later
      // delivery confirmation to it.
      return { kind: "sent", rendered, providerMessageId: data?.id ?? null };
    } catch (err) {
      if (reminder) return uncertainReminder();
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  await logEmailSend({
    templateKey,
    to,
    status: "failed",
    error: lastError.message,
    context,
  });
  return { kind: "failed", error: lastError };
}

/** Centralised send. All public senders below call this. Contract (callers
 *  rely on it): resolves the rendered email on success, null when the send
 *  was skipped (template paused via admin UI, or no API key without
 *  requireKey), and throws on provider failure — or on a missing key when
 *  requireKey is set. */
async function send(
  templateKey: EmailTemplateKey,
  to: string,
  vars: Record<string, unknown>,
  opts: SendOpts = {},
): Promise<RenderedEmail | null> {
  const outcome = await sendCore(templateKey, to, vars, {
    entityType: opts.entityType,
    entityId: opts.entityId,
    idempotencyKey: opts.idempotencyKey,
    outboxId: opts.outboxId,
  });
  switch (outcome.kind) {
    case "sent":
      return outcome.rendered;
    case "skipped_disabled":
      return null;
    case "skipped_no_key":
      if (opts.requireKey) {
        throw new Error("RESEND_API_KEY is not set");
      }
      return null;
    case "failed":
    case "refused":
      throw outcome.error;
  }
}

/**
 * Outbox-dispatcher entry point: send any template by key, returning a plain
 * outcome instead of throwing. Promotional policy refusals carry a finite code
 * so outbox never mistakes them for retryable provider failures. Legacy/essential
 * rendering uses renderWithOverrides; the separate Rewards promotion requires
 * pinned bytes and a successful pause-state read. "skipped" covers both
 * an admin-paused template and a missing API key — in both cases nothing was
 * delivered, and the email_sends row records which one it was.
 */
export async function sendByTemplateKey(
  templateKey: SendableEmailTemplateKey,
  to: string,
  vars: Record<string, unknown>,
  opts?: Pick<SendContext, "entityType" | "entityId" | "idempotencyKey" | "outboxId">,
): Promise<TemplateSendOutcome> {
  let outcome: CoreOutcome;
  try {
    outcome = await sendCore(templateKey, to, vars, opts ?? {});
  } catch (err) {
    // A render-time crash (e.g. an unknown template key from a stale outbox
    // row) must surface as an honest, logged failure — never an unlogged
    // exception that the dispatcher might misread.
    const reminder = templateKey === REWARDS_PROMOTIONAL_TEMPLATE_KEY && Object.hasOwn(vars, "returnReminderKey");
    const error = reminder ? new Error("reminder_reconciliation_required")
      : err instanceof Error ? err : new Error(String(err));
    await logEmailSend({
      templateKey,
      to,
      status: "failed",
      error: error.message,
      context: opts,
    });
    return reminder ? { outcome: "refused", code: "reminder_reconciliation_required" } : "failed";
  }
  switch (outcome.kind) {
    case "sent":
      return "sent";
    case "failed":
      return "failed";
    case "refused":
      return { outcome: "refused", code: outcome.code };
    default:
      return "skipped";
  }
}

/**
 * As `sendByTemplateKey`, but returns what was actually rendered and the
 * provider's message id.
 *
 * It exists for the Events ticket-delivery route, which has to tell a separate
 * service three different things apart: nothing was sent, the provider accepted
 * the message (and which one), or it refused. A bare "sent" string cannot carry
 * the id, and recording an acceptance without one would leave nothing to match
 * a later delivery confirmation against.
 *
 * Same choke point: render with overrides, one retry, log to email_sends.
 */
export async function sendTemplateWithResult(
  templateKey: SendableEmailTemplateKey,
  to: string,
  vars: Record<string, unknown>,
  opts?: SendContext,
): Promise<
  | { outcome: "sent"; providerMessageId: string | null; rendered: RenderedEmail }
  | { outcome: "failed"; error: string }
  | { outcome: "skipped"; reason: "no_key" | "disabled" }
> {
  let result: CoreOutcome;
  try {
    result = await sendCore(templateKey, to, vars, opts ?? {});
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await logEmailSend({ templateKey, to, status: "failed", error: error.message, context: opts });
    return { outcome: "failed", error: error.message };
  }
  switch (result.kind) {
    case "sent":
      return {
        outcome: "sent",
        providerMessageId: result.providerMessageId,
        rendered: result.rendered,
      };
    case "failed":
    case "refused":
      return { outcome: "failed", error: result.error.message };
    case "skipped_no_key":
      return { outcome: "skipped", reason: "no_key" };
    default:
      return { outcome: "skipped", reason: "disabled" };
  }
}

// ─── Public senders ───────────────────────────────────────────────────────

/** Confirm to an applicant that we've received their application. Best-effort. */
export async function sendApplicationReceived(
  to: string,
  fullName: string,
  opts?: SendContext,
): Promise<void> {
  await send("application-received", to, { fullName }, opts);
}

/** Invite a shortlisted candidate to book an interview. Best-effort. */
export async function sendInterviewInvite(
  to: string,
  fullName: string,
  bookingUrl: string,
  opts?: SendContext,
): Promise<void> {
  await send("interview-invite", to, { fullName, bookingUrl }, opts);
}

export interface InterviewConfirmationVars {
  /** Human time in UK time, e.g. "Monday 23 June 2026, 2:00 pm". */
  whenLabel: string;
  durationLabel: string;
  /** Join link, or "" if not set yet. */
  meetingUrl: string;
  googleUrl: string;
  icsUrl: string;
  detailsUrl: string;
  /** true when this is a time change, not the first confirmation. */
  updated?: boolean;
}

/** Confirm (or update) a booked interview to the candidate — time, link,
 *  add-to-calendar. Best-effort. */
export async function sendInterviewConfirmation(
  to: string,
  fullName: string,
  vars: InterviewConfirmationVars,
  opts?: SendContext,
): Promise<void> {
  const { updated, ...rest } = vars;
  await send(
    "interview-confirmed",
    to,
    { fullName, ...rest, updated: updated ? "yes" : "" },
    opts,
  );
}

/** Tell a candidate their scheduled interview was cancelled. Best-effort. */
export async function sendInterviewCancellation(
  to: string,
  fullName: string,
  opts?: SendContext,
): Promise<void> {
  await send("interview-cancelled", to, { fullName }, opts);
}

/** Send a sign-in magic link. Critical: throws if not configured. */
export async function sendMagicLink(
  to: string,
  linkUrl: string,
  opts?: SendContext,
): Promise<void> {
  await send("magic-link", to, { linkUrl }, { requireKey: true, ...opts });
}

/** Send a password-reset link. Critical: throws if not configured. */
export async function sendPasswordResetLink(
  to: string,
  linkUrl: string,
  opts?: SendContext,
): Promise<void> {
  await send("password-reset", to, { linkUrl }, { requireKey: true, ...opts });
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
  opts?: SendContext,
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
    { requireKey: true, ...opts },
  );
}

/** Send an admin invite to someone. Critical (super-admin-initiated). */
export async function sendAdminInvite(
  to: string,
  inviterName: string,
  acceptUrl: string,
  expiresInDays = 7,
  opts?: SendContext,
): Promise<void> {
  await send(
    "admin-invite",
    to,
    { inviterName, acceptUrl, expiresInDays },
    { requireKey: true, ...opts },
  );
}

/** Send a 6-digit OTP code for /join/apply email verification. Critical. */
export async function sendOtpCode(
  to: string,
  code: string,
  expiresMinutes = 10,
  opts?: SendContext,
): Promise<void> {
  await send(
    "otp-code",
    to,
    { code, expiresMinutes },
    { requireKey: true, ...opts },
  );
}

export interface WaitlistWelcomeDetails {
  /** Full name if we have one; the template uses only the first word. */
  fullName?: string | null;
  /** True for a giveaway entry: adds the two steps that complete it. */
  giveaway?: boolean;
  /** The entrant's Instagram handle without the @ (giveaway entries only). */
  instagramHandle?: string | null;
}

/** Welcome a new waitlist member. Best-effort: resolves to true when the
 *  provider accepted the message, false when the send was skipped (template
 *  paused, or no API key), and throws on provider failure. */
export async function sendWaitlistWelcome(
  to: string,
  details: WaitlistWelcomeDetails = {},
  opts?: SendContext,
): Promise<boolean> {
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "https://accqui.com";
  const rendered = await send(
    "waitlist-welcome",
    to,
    {
      firstName: details.fullName ?? "",
      giveaway: details.giveaway === true,
      instagramHandle: details.instagramHandle ?? "",
      instagramAccount: `@${INSTAGRAM_ACCOUNT.handle}`,
      instagramUrl: INSTAGRAM_ACCOUNT.url,
      waitlistUrl: `${origin}/waitlist`,
    },
    opts,
  );
  return rendered !== null;
}

/** Thank someone who shared their renting story via the waitlist review flow,
 *  and confirm their giveaway entry. Best-effort (mirrors sendWaitlistWelcome:
 *  no requireKey), so a send hiccup never blocks the review submission. */
export async function sendRentingReviewThanks(
  email: string,
  firstName: string,
  opts?: SendContext,
): Promise<void> {
  await send("renting-review-thanks", email, { firstName }, opts);
}

/** Nudge an applicant whose application is still in progress (draft) — their
 *  progress is saved and they can continue from /portal. Critical key gating
 *  mirrors the other manual admin sends; throws if not configured. */
export async function sendApplicationFollowUp(
  to: string,
  firstName: string,
  resumeUrl: string,
  opts?: SendContext,
): Promise<void> {
  await send(
    "application-follow-up",
    to,
    { firstName, resumeUrl },
    { requireKey: true, ...opts },
  );
}

/** Invite a Restart London applicant to apply for an internship at Accqui.
 *  Sent manually by an admin. Critical key gating mirrors sendApplicationFollowUp
 *  (throws if not configured). The unsubscribeUrl var also drives the
 *  List-Unsubscribe headers attached in sendCore. */
export async function sendRestartLondonInvite(
  to: string,
  vars: { firstName: string; unsubscribeUrl: string },
  opts?: SendContext,
): Promise<void> {
  await send(
    "restart-london-invite",
    to,
    { firstName: vars.firstName, unsubscribeUrl: vars.unsubscribeUrl },
    { requireKey: true, ...opts },
  );
}

/** Thank a storyteller who left an email with their story. Best-effort. */
export async function sendStoryThanks(
  to: string,
  opts?: SendContext,
): Promise<void> {
  await send("story-thanks", to, {}, opts);
}

/** Send the human-decision outcome email when an admin marks an application
 *  rejected (not_selected) or waitlisted. Best-effort at call sites.
 *
 *  Returns "sent" or "skipped" (template paused / no API key) so the caller
 *  can audit the TRUE outcome; a provider failure throws as before. */
export async function sendApplicationDecision(
  to: string,
  fullName: string,
  kind: "not_selected" | "waitlisted",
  opts?: SendContext,
): Promise<"sent" | "skipped"> {
  const key: EmailTemplateKey =
    kind === "not_selected" ? "application-not-selected" : "application-waitlisted";
  const rendered = await send(key, to, { fullName }, opts);
  return rendered ? "sent" : "skipped";
}

/**
 * Warm "your application moved forward" email for the forward milestones
 * (shortlisted / interview_invited / offer / accepted). Copy is chosen inside
 * the template by `status`. Best-effort; returns the true outcome to audit.
 */
export async function sendApplicationStatusUpdate(
  to: string,
  fullName: string,
  status: string,
  opts?: SendContext,
): Promise<"sent" | "skipped"> {
  const rendered = await send("application-status-update", to, { fullName, status }, opts);
  return rendered ? "sent" : "skipped";
}

/** Invite someone to the London beta cohort with their one-time accept URL.
 *  Best-effort gating; the calling action treats a thrown send failure as
 *  reason to revoke the half-created invite. */
export async function sendBetaInvite(
  to: string,
  inviteUrl: string,
  opts?: SendContext,
): Promise<void> {
  await send("beta-invite", to, { inviteUrl }, opts);
}

/** Confirm a tenant's move-in record exists and hand them its URL.
 *  Single transactional send. Best-effort. */
export async function sendRecordCreated(
  to: string,
  recordUrl: string,
  opts?: SendContext,
): Promise<void> {
  await send("record-created", to, { recordUrl }, opts);
}

/** Manually triggered feedback request to a beta cohort member. Best-effort. */
export async function sendFeedbackRequest(
  to: string,
  firstName?: string,
  opts?: SendContext,
): Promise<void> {
  await send("feedback-request", to, { firstName: firstName ?? "" }, opts);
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
  opts?: SendContext,
): Promise<void> {
  await send(
    "heard-edition",
    to,
    {
      number: vars.number,
      title: vars.title,
      url: vars.url,
    },
    opts,
  );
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
  opts?: SendContext,
): Promise<"sent" | "skipped"> {
  const rendered = await send(
    "candidate-feedback",
    to,
    {
      fullName,
      roleAppliedFor,
      strengths: sections.strengths,
      improvementAreas: sections.improvementAreas,
      suggestedNextSteps: sections.suggestedNextSteps,
      portalUrl: sections.portalUrl,
    },
    opts,
  );
  return rendered ? "sent" : "skipped";
}
