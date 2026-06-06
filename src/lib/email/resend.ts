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
      <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:${RUST};">
        Accqui · TalentOS
      </p>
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
      <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:${RUST};">
        Accqui · TalentOS
      </p>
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
