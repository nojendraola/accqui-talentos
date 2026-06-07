// Server-only email helper. Sends the "we've received your application"
// confirmation via Resend.
//
// Dev ergonomics: if RESEND_API_KEY is missing we log a warning and no-op,
// so the application flow works locally without an email provider configured.
// In production the key is set and the email is sent for real.
//
// Server-only: this reads RESEND_API_KEY and must never be bundled for the
// browser. It is imported only from the "use server" submit action, which
// keeps it server-side. (We avoid the `server-only` package to honour the
// build contract's "no new dependencies" rule.)
import { Resend } from "resend";

// Mission palette (kept inline — this file ships no CSS, and email clients
// require inline styles anyway).
const PAPER = "#F4EFE2";
const INK = "#1C160E";
const RUST = "#A8472C";

// Play palette used by magic-link emails (we route around Supabase SMTP for
// these — Supabase's default SMTP is rate-limited + spam-flagged, and the
// user's Resend setup with accqui.com is the right reliable path).
const PLAY_PAPER = "#F7F6F3";
const PLAY_INK = "#111111";
const PLAY_BLUE = "#2D5BFF";
const PLAY_MUTED = "#6B675F";

// Public URLs to the brand assets. We use raster PNGs (not SVG) because the
// major email clients (Outlook, Gmail, Apple Mail) historically render raster
// much more reliably than SVG. Hosted on accqui.com so the assets are CDN-
// warm + carry our domain reputation (helps deliverability vs hot-linking
// from external CDNs).
//
// Wide horizontal lockup (icon + wordmark) for the email hero — bigger brand
// arrival than the previous tiny 44×44 mark. Served at 2× display size so it
// stays crisp on Retina inboxes.
const BRAND_LOCKUP_URL = "https://accqui.com/logo-wide-1200.png";

/**
 * Render the standard email header lockup: wide horizontal Accqui mark
 * centred above the body, with a small eyebrow tag beneath. Used by every
 * transactional email so the brand arrival is consistent across the inbox.
 *
 * The lockup is rendered at 240px wide (480px on Retina via the natural
 * 2x downscale of the 1200px source PNG) and centre-aligned — feels like
 * a real piece of correspondence, not a templated notification.
 */
function emailHeader(eyebrow: string, accentColor: string = PLAY_BLUE): string {
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 32px;">
      <tr>
        <td align="center" style="padding:0 0 16px;">
          <img src="${BRAND_LOCKUP_URL}" alt="Accqui" width="240" style="display:block;max-width:240px;height:auto;border:0;outline:none;text-decoration:none;" />
        </td>
      </tr>
      <tr>
        <td align="center">
          <div style="font-size:11px;font-weight:800;letter-spacing:0.22em;text-transform:uppercase;color:${accentColor};line-height:1;">
            ${eyebrow}
          </div>
        </td>
      </tr>
    </table>
  `;
}

/**
 * Confirm to an applicant that we've received their application.
 * Never throws on a missing key — callers may still want the submit to
 * succeed even if email isn't configured. (The submit action also wraps
 * this in try/catch so a provider outage never fails a submission.)
 */
export async function sendApplicationReceived(
  to: string,
  fullName: string,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn(
      "[email] RESEND_API_KEY not set — skipping application-received email (no-op in dev).",
    );
    return;
  }

  const from = process.env.RESEND_FROM_EMAIL || "hello@accqui.com";
  // First name only, for a warmer greeting. Falls back to a friendly default.
  const firstName = (fullName || "").trim().split(/\s+/)[0] || "there";

  const subject = "We've got your application — thank you";

  const text = [
    `Hi ${firstName},`,
    "",
    "Thank you for applying to join us at Accqui. Your application has landed safely, and we're glad you're here.",
    "",
    "Here's what happens next: we read every single application ourselves — properly, not a keyword scan. It takes us a little time to do that justice, so please bear with us. If your story resonates, we'll be in touch to talk.",
    "",
    "You can return to your application any time, and there's nothing more you need to do for now.",
    "",
    "Thank you for wanting to help us fix renting in Britain. It matters.",
    "",
    "— Ola, Accqui",
  ].join("\n");

  const html = `
  <div style="margin:0;padding:0;background:${PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
      ${emailHeader("Accqui · TalentOS", RUST)}
      <h1 style="margin:0 0 24px;font-size:30px;line-height:1.1;font-weight:700;color:${INK};">
        We've got your application.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">Hi ${firstName},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        Thank you for applying to join us at Accqui. Your application has landed safely, and we're glad you're here.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        Here's what happens next: we read every single application ourselves &mdash; properly, not a keyword scan. It takes us a little time to do that justice, so please bear with us. If your story resonates, we'll be in touch to talk.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        You can return to your application any time, and there's nothing more you need to do for now.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;">
        Thank you for wanting to help us fix renting in Britain. It matters.
      </p>
      <p style="margin:0;font-size:16px;line-height:1.6;color:${RUST};font-weight:600;">
        &mdash; Ola, Accqui
      </p>
    </div>
  </div>`;

  const resend = new Resend(apiKey);
  // Resend returns { data, error } rather than throwing; surface a real error
  // so the caller's try/catch can log it (without failing the submission).
  const { error } = await resend.emails.send({
    from,
    to,
    subject,
    text,
    html,
  });
  if (error) {
    throw new Error(`Resend failed: ${error.message ?? String(error)}`);
  }
}

/**
 * Invite a shortlisted candidate to book an interview. The bookingUrl is the
 * absolute /book/<interviewId> link — that interview-id UUID is the capability
 * that lets the (unauthenticated) candidate view their booking page.
 *
 * Env-gated like sendApplicationReceived: no-ops with a warning if
 * RESEND_API_KEY is unset, and surfaces Resend's error object as a throw so
 * the calling server action can log it without failing the approval.
 */
export async function sendInterviewInvite(
  to: string,
  fullName: string,
  bookingUrl: string,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn(
      "[email] RESEND_API_KEY not set — skipping interview-invite email (no-op in dev).",
    );
    return;
  }

  const from = process.env.RESEND_FROM_EMAIL || "hello@accqui.com";
  const firstName = (fullName || "").trim().split(/\s+/)[0] || "there";

  const subject = "Let's talk — book a time with us";

  const text = [
    `Hi ${firstName},`,
    "",
    "We've read your application properly, and we'd love to talk. This is the bit we look forward to most.",
    "",
    "Pick a time that suits you here:",
    bookingUrl,
    "",
    "It's an honest conversation, not an interrogation — we want to understand how you think and what you'd want to build with us. Come as you are.",
    "",
    "If none of the times work, just reply to this email and we'll find something that does.",
    "",
    "Looking forward to it.",
    "",
    "— Ola, Accqui",
  ].join("\n");

  const html = `
  <div style="margin:0;padding:0;background:${PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
      ${emailHeader("Accqui · TalentOS", RUST)}
      <h1 style="margin:0 0 24px;font-size:30px;line-height:1.1;font-weight:700;color:${INK};">
        Let's talk.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">Hi ${firstName},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        We've read your application properly, and we'd love to talk. This is the bit we look forward to most.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;">
        Pick a time that suits you:
      </p>
      <p style="margin:0 0 28px;">
        <a href="${bookingUrl}" style="display:inline-block;background:${INK};color:${PAPER};text-decoration:none;font-size:16px;font-weight:600;padding:14px 28px;">
          Book a time &rarr;
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        It's an honest conversation, not an interrogation &mdash; we want to understand how you think and what you'd want to build with us. Come as you are.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;">
        If none of the times work, just reply to this email and we'll find something that does.
      </p>
      <p style="margin:0;font-size:16px;line-height:1.6;color:${RUST};font-weight:600;">
        &mdash; Ola, Accqui
      </p>
    </div>
  </div>`;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to,
    subject,
    text,
    html,
  });
  if (error) {
    throw new Error(`Resend failed: ${error.message ?? String(error)}`);
  }
}

/**
 * Send a sign-in magic link email via Resend, bypassing Supabase's default SMTP.
 * The `linkUrl` is the action_link returned by supabase.auth.admin.generateLink.
 *
 * Why bypass Supabase SMTP: it's rate-limited (4/hr on free tier), the
 * default from-address is `noreply@mail.app.supabase.io` (spam-flagged), and
 * we already have Resend wired with the verified accqui.com domain. Sending
 * from `hello@accqui.com` via Resend is reliable and on-brand.
 *
 * Env-gated: if RESEND_API_KEY is missing, throws so the caller surfaces a
 * clear error (unlike the other senders which no-op — for magic links we
 * MUST fail loudly because the user is actively waiting for the email).
 */
export async function sendMagicLink(
  to: string,
  linkUrl: string,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("RESEND_API_KEY is not set");
  }

  const from = process.env.RESEND_FROM_EMAIL || "hello@accqui.com";
  const subject = "Your Accqui sign-in link";

  const text = [
    "Hi,",
    "",
    "Click the link below to sign in to your Accqui application portal:",
    "",
    linkUrl,
    "",
    "The link is good for a single use — if it expires, just request another from /portal.",
    "If you didn't ask for this, you can safely ignore this email.",
    "",
    "— Accqui",
  ].join("\n");

  const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">

      ${emailHeader("Accqui · sign in", PLAY_BLUE)}

      <h1 style="margin:0 0 24px;font-size:28px;line-height:1.15;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        Here's your sign-in link.
      </h1>

      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Click the button below to sign in. The link is good for one use.
      </p>

      <p style="margin:0 0 28px;">
        <a href="${linkUrl}" style="display:inline-block;background:${PLAY_INK};color:${PLAY_PAPER};text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:999px;">
          Sign in to Accqui &rarr;
        </a>
      </p>

      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Or paste this link into your browser:<br>
        <a href="${linkUrl}" style="color:${PLAY_BLUE};word-break:break-all;text-decoration:underline;">${linkUrl}</a>
      </p>

      <hr style="border:none;height:1px;background:rgba(17,17,17,0.12);margin:28px 0;">

      <p style="margin:0;font-size:13px;line-height:1.6;color:${PLAY_MUTED};">
        If you didn't ask for this link, you can safely ignore this email &mdash; nobody can sign in without it.
      </p>
    </div>
  </div>`;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({ from, to, subject, text, html });
  if (error) {
    throw new Error(`Resend failed: ${error.message ?? String(error)}`);
  }
}

/**
 * Send a password-reset link via Resend. Same shape as sendMagicLink — the
 * `linkUrl` is the action_link from supabase.auth.admin.generateLink with
 * type=recovery. We deliver it ourselves rather than letting Supabase's
 * default SMTP do it (for reliability + branding consistency).
 */
export async function sendPasswordResetLink(
  to: string,
  linkUrl: string,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not set");

  const from = process.env.RESEND_FROM_EMAIL || "hello@accqui.com";
  const subject = "Reset your Accqui password";

  const text = [
    "Hi,",
    "",
    "Click the link below to reset your Accqui password:",
    "",
    linkUrl,
    "",
    "The link is good for a single use and expires in an hour. If you didn't ask for this, you can safely ignore this email — your password won't be changed.",
    "",
    "— Accqui",
  ].join("\n");

  const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">

      ${emailHeader("Accqui · reset password", PLAY_BLUE)}

      <h1 style="margin:0 0 24px;font-size:28px;line-height:1.15;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        Reset your password.
      </h1>

      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Click the button below to pick a new password. The link is good for one use, for the next hour.
      </p>

      <p style="margin:0 0 28px;">
        <a href="${linkUrl}" style="display:inline-block;background:${PLAY_INK};color:${PLAY_PAPER};text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:999px;">
          Set a new password &rarr;
        </a>
      </p>

      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Or paste this link into your browser:<br>
        <a href="${linkUrl}" style="color:${PLAY_BLUE};word-break:break-all;text-decoration:underline;">${linkUrl}</a>
      </p>

      <hr style="border:none;height:1px;background:rgba(17,17,17,0.12);margin:28px 0;">

      <p style="margin:0;font-size:13px;line-height:1.6;color:${PLAY_MUTED};">
        If you didn't ask to reset your password, you can safely ignore this email — your password won't change.
      </p>
    </div>
  </div>`;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({ from, to, subject, text, html });
  if (error) {
    throw new Error(`Resend failed: ${error.message ?? String(error)}`);
  }
}

export interface FeedbackEmailSections {
  strengths: string[];
  improvementAreas: string[];
  suggestedNextSteps: string[];
  /** Absolute URL to the candidate's portal feedback page. */
  portalUrl: string;
}

/** Minimal HTML escaping for user/AI-authored strings embedded in an email. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Send admin-APPROVED interview feedback to a candidate who was not selected.
 * Only ever called from the super-admin "send" route, AFTER the safety check
 * has passed and a human has approved the content. Env-gated no-op like the
 * other senders. Template follows the product spec (warm, constructive, honest).
 */
export async function sendCandidateInterviewFeedback(
  to: string,
  fullName: string,
  roleAppliedFor: string,
  sections: FeedbackEmailSections,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn(
      "[email] RESEND_API_KEY not set — skipping candidate-feedback email (no-op in dev).",
    );
    return;
  }

  const from = process.env.RESEND_FROM_EMAIL || "hello@accqui.com";
  const firstName = (fullName || "").trim().split(/\s+/)[0] || "there";
  const role = roleAppliedFor?.trim() || "the role";

  const subject = "Thank you for interviewing with Accqui";

  const bullets = (items: string[]): string =>
    items.length > 0
      ? items.map((i) => `• ${i}`).join("\n")
      : "• (no specific points were noted)";

  const text = [
    `Hi ${firstName},`,
    "",
    `Thank you again for taking the time to interview with Accqui for ${role}.`,
    "",
    "After careful review, we won't be moving forward on this occasion.",
    "",
    "We really appreciate the time and effort you put into the process, so we wanted to share some feedback that may be useful for you.",
    "",
    "What stood out:",
    bullets(sections.strengths),
    "",
    "Areas to keep building:",
    bullets(sections.improvementAreas),
    "",
    "Suggested next steps:",
    bullets(sections.suggestedNextSteps),
    "",
    `You can also view your feedback inside your Accqui candidate portal: ${sections.portalUrl}`,
    "",
    "We'd be happy to keep you in mind for future opportunities where there may be a stronger fit.",
    "",
    "Thank you again,",
    "The Accqui team",
  ].join("\n");

  const htmlList = (items: string[]): string =>
    items.length > 0
      ? `<ul style="margin:0 0 18px;padding-left:20px;">${items
          .map(
            (i) =>
              `<li style="margin:0 0 6px;font-size:16px;line-height:1.6;color:${INK};">${escapeHtml(
                i,
              )}</li>`,
          )
          .join("")}</ul>`
      : `<p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${INK};">(no specific points were noted)</p>`;

  const html = `
  <div style="margin:0;padding:0;background:${PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
      ${emailHeader("Accqui · TalentOS", RUST)}
      <h1 style="margin:0 0 24px;font-size:28px;line-height:1.15;font-weight:700;color:${INK};">
        Thank you for interviewing with us.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">Hi ${firstName},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        Thank you again for taking the time to interview with Accqui for ${escapeHtml(role)}.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        After careful review, we won't be moving forward on this occasion. We really appreciate the time and effort you put in, so we wanted to share some feedback that may be useful for you.
      </p>
      <p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${RUST};">What stood out</p>
      ${htmlList(sections.strengths)}
      <p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${RUST};">Areas to keep building</p>
      ${htmlList(sections.improvementAreas)}
      <p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${RUST};">Suggested next steps</p>
      ${htmlList(sections.suggestedNextSteps)}
      <p style="margin:0 0 28px;">
        <a href="${sections.portalUrl}" style="display:inline-block;background:${INK};color:${PAPER};text-decoration:none;font-size:16px;font-weight:600;padding:14px 28px;">
          View your feedback &rarr;
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        We'd be happy to keep you in mind for future opportunities where there may be a stronger fit.
      </p>
      <p style="margin:0;font-size:16px;line-height:1.6;color:${RUST};font-weight:600;">
        &mdash; The Accqui team
      </p>
    </div>
  </div>`;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({ from, to, subject, text, html });
  if (error) {
    throw new Error(`Resend failed: ${error.message ?? String(error)}`);
  }
}
