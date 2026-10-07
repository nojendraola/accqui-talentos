// Email template registry: the source of truth for every email Accqui
// sends. Each template declares its metadata (name, when it's sent,
// variables) and its rendering functions for subject, plain text, and HTML.
//
// /admin/email-templates reads from this registry to show admins every
// template (read-only for now; DB-backed overrides for editing come in
// a follow-up).
//
// resend.ts senders call renderEmailTemplate(key, vars) which delegates
// here, so this is the only place to change copy.
//
// Why a registry instead of separate files: makes the admin UI trivial
// (one Object.values() iteration). And because the templates are small,
// keeping them co-located beats a directory tree.

// ─── Palette constants ────────────────────────────────────────────────────
// Inline because email clients require inline styles.
const PAPER = "#F4EFE2";
const INK = "#1C160E";
const RUST = "#A8472C";
const PLAY_PAPER = "#F7F6F3";
const PLAY_INK = "#111111";
const PLAY_BLUE = "#2D5BFF";
const PLAY_MUTED = "#6B675F";
const BRAND_LOCKUP_URL = "https://accqui.com/logo-wide-1200.png";
/** Exact 2× raster of the supplied accqui-logo.svg (980×308), flattened onto white for email clients. */
const VOUCHER_LOCKUP_ON_WHITE_URL = "https://accqui.com/accqui-logo-email-on-white.png";

/** Standard email header with the wide horizontal Accqui lockup. */
function emailHeader(eyebrow: string, accentColor: string = PLAY_BLUE, lockupUrl: string = BRAND_LOCKUP_URL): string {
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 32px;">
      <tr>
        <td align="center" style="padding:0 0 16px;">
          <img src="${lockupUrl}" alt="Accqui" width="240" style="display:block;max-width:240px;height:auto;border:0;outline:none;text-decoration:none;" />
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

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ─── Template type ────────────────────────────────────────────────────────

export type EmailTemplateKey =
  | "application-received"
  | "interview-invite"
  | "interview-confirmed"
  | "interview-cancelled"
  | "magic-link"
  | "password-reset"
  | "verify-email"
  | "candidate-feedback"
  | "otp-code"
  | "admin-invite"
  | "welcome-temp-password"
  | "waitlist-welcome"
  | "renting-review-thanks"
  | "story-thanks"
  | "events-tickets"
  | "offer-vouchers"
  | "application-not-selected"
  | "application-waitlisted"
  | "beta-invite"
  | "record-created"
  | "feedback-request"
  | "heard-edition"
  | "application-follow-up"
  | "application-status-update"
  | "restart-london-invite";

export interface TemplateVariable {
  name: string;
  description: string;
  /** Sample value for previewing in the admin UI. */
  sample: unknown;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export interface EmailTemplate {
  key: EmailTemplateKey;
  /** Human-readable name shown in the admin UI. */
  name: string;
  /** One-line description of what this email is about. */
  description: string;
  /** When this email gets sent. */
  when: string;
  /** Whether failure to send is a critical user-blocking event. */
  criticality: "critical" | "best-effort";
  /** Optional sender display-name override (defaults to RESEND_FROM_NAME). */
  fromName?: string;
  /** Optional sender address override (defaults to RESEND_FROM_EMAIL). */
  fromEmail?: string;
  /** Optional Reply-To override. Defaults to hello@accqui.com, the monitored
   *  general mailbox. Set this only when the template's own copy directs the
   *  reader somewhere else, so a reply reaches the address the message named. */
  replyTo?: string;
  /** Documented variables this template uses. */
  variables: TemplateVariable[];
  /** Render the email from the given variables. */
  render: (vars: Record<string, unknown>) => RenderedEmail;
}

// ─── Templates ────────────────────────────────────────────────────────────

const applicationReceived: EmailTemplate = {
  key: "application-received",
  name: "Application received",
  description:
    "Confirmation email sent when someone successfully submits an application.",
  when: "Triggered by /join/apply submit-action, on successful insert into applicants.",
  criticality: "best-effort",
  variables: [
    {
      name: "fullName",
      description: "Applicant's full name (we use only the first word).",
      sample: "Nisarg Shah",
    },
  ],
  render: (vars) => {
    const fullName = String(vars.fullName ?? "");
    const firstName = fullName.trim().split(/\s+/)[0] || "there";
    const subject = "We've got your application";
    const text = [
      `Hi ${firstName},`,
      "",
      "Thank you for applying to help build Accqui. Your application has landed safely, and we're glad you're here.",
      "",
      "Here's what happens next: a real person reads every application and makes the call, so it takes us a little time to give yours the attention it deserves. If it speaks to us, we'll be in touch for a chat.",
      "",
      "You can return to your application any time, and there's nothing more you need to do for now.",
      "",
      "Thank you for wanting to help build something useful for tenants. It means a lot.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
      ${emailHeader("Accqui · your application", RUST)}
      <h1 style="margin:0 0 24px;font-size:30px;line-height:1.1;font-weight:700;color:${INK};">
        We've got your application.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">Hi ${escapeHtml(firstName)},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        Thank you for applying to help build Accqui. Your application has landed safely, and we're glad you're here.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        Here's what happens next: a real person reads every application and makes the call, so it takes us a little time to give yours the attention it deserves. If it speaks to us, we'll be in touch for a chat.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        You can return to your application any time, and there's nothing more you need to do for now.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;">
        Thank you for wanting to help build something useful for tenants. It means a lot.
      </p>
      <p style="margin:0;font-size:16px;line-height:1.6;color:${RUST};font-weight:600;">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const interviewInvite: EmailTemplate = {
  key: "interview-invite",
  name: "Interview invite",
  description:
    "Sent to a shortlisted candidate with a /book/<interview-id> link to pick an interview time.",
  when: "Triggered when an admin approves a candidate for an interview.",
  criticality: "best-effort",
  variables: [
    {
      name: "fullName",
      description: "Candidate's full name (we use only the first word).",
      sample: "Nisarg Shah",
    },
    {
      name: "bookingUrl",
      description: "Absolute URL to the candidate's /book/<id> page.",
      sample: "https://accqui.com/book/abc-123-uuid",
    },
  ],
  render: (vars) => {
    const fullName = String(vars.fullName ?? "");
    const bookingUrl = String(vars.bookingUrl ?? "");
    const firstName = fullName.trim().split(/\s+/)[0] || "there";
    const subject = "Let's talk, book a time with us";
    const text = [
      `Hi ${firstName},`,
      "",
      "We've read your application properly, and we'd love to talk. This is the bit we look forward to most.",
      "",
      "Pick a time that suits you here:",
      bookingUrl,
      "",
      "It's an honest conversation, not an interrogation. We want to understand how you think and what you'd want to build with us. Come as you are.",
      "",
      "If none of the times work, just reply to this email and we'll find something that does.",
      "",
      "Looking forward to it.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
      ${emailHeader("Accqui · interviews", RUST)}
      <h1 style="margin:0 0 24px;font-size:30px;line-height:1.1;font-weight:700;color:${INK};">
        Let's talk.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">Hi ${escapeHtml(firstName)},</p>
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
        It's an honest conversation, not an interrogation. We want to understand how you think and what you'd want to build with us. Come as you are.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;">
        If none of the times work, just reply to this email and we'll find something that does.
      </p>
      <p style="margin:0;font-size:16px;line-height:1.6;color:${RUST};font-weight:600;">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const interviewConfirmed: EmailTemplate = {
  key: "interview-confirmed",
  name: "Interview confirmed",
  description:
    "Sent to a candidate after they pick an offered time on /book. Confirms the time, the joining link (if set), and add-to-calendar links.",
  when: "Triggered when a candidate selects an interview slot.",
  criticality: "best-effort",
  variables: [
    { name: "fullName", description: "Candidate's full name (first word used).", sample: "Nisarg Shah" },
    { name: "whenLabel", description: "Human time in UK time, e.g. 'Monday 23 June 2026, 2:00 pm'.", sample: "Monday 23 June 2026, 2:00 pm" },
    { name: "durationLabel", description: "e.g. '30 minutes'.", sample: "30 minutes" },
    { name: "meetingUrl", description: "Join link, or empty if not set yet.", sample: "" },
    { name: "googleUrl", description: "Add-to-Google-Calendar URL.", sample: "https://calendar.google.com/calendar/render?action=TEMPLATE" },
    { name: "icsUrl", description: "Download .ics URL (Apple/Outlook).", sample: "https://accqui.com/book/abc/calendar" },
    { name: "detailsUrl", description: "The candidate's /book page for live details.", sample: "https://accqui.com/book/abc" },
    { name: "updated", description: "'yes' when this is a time change (vs the first confirmation).", sample: "" },
  ],
  render: (vars) => {
    const fullName = String(vars.fullName ?? "");
    const whenLabel = String(vars.whenLabel ?? "");
    const durationLabel = String(vars.durationLabel ?? "");
    const meetingUrl = String(vars.meetingUrl ?? "");
    const googleUrl = String(vars.googleUrl ?? "");
    const icsUrl = String(vars.icsUrl ?? "");
    const detailsUrl = String(vars.detailsUrl ?? "");
    const updated = String(vars.updated ?? "") === "yes";
    const firstName = fullName.trim().split(/\s+/)[0] || "there";
    const subject = updated ? "Your interview time has changed" : "Your interview is confirmed";
    const lead = updated
      ? "Your interview time has changed. Here are the new details:"
      : "You're booked in. Here are the details:";

    const text = [
      `Hi ${firstName},`,
      "",
      lead,
      "",
      `When: ${whenLabel} (UK time)`,
      durationLabel ? `How long: ${durationLabel}` : "",
      meetingUrl
        ? `Join: ${meetingUrl}`
        : "We'll send the joining link nearer the time.",
      "",
      "Add it to your calendar:",
      `Google Calendar: ${googleUrl}`,
      `Apple / Outlook (.ics): ${icsUrl}`,
      "",
      `See your interview details any time: ${detailsUrl}`,
      "",
      "If you need to change anything, just reply to this email.",
      "",
      "Looking forward to it.",
      "",
      "The Accqui team",
    ]
      .filter((l) => l !== "")
      .join("\n");

    const joinBlock = meetingUrl
      ? `<p style="margin:0 0 18px;font-size:16px;line-height:1.6;">Join here: <a href="${meetingUrl}" style="color:${RUST};font-weight:600;">${escapeHtml(meetingUrl)}</a></p>`
      : `<p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:#6B675F;">We&rsquo;ll send the joining link nearer the time.</p>`;

    const html = `
  <div style="margin:0;padding:0;background:${PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
      ${emailHeader("Accqui · interviews", RUST)}
      <h1 style="margin:0 0 24px;font-size:30px;line-height:1.1;font-weight:700;color:${INK};">
        ${updated ? "Your interview time has changed." : "You&rsquo;re booked in."}
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">Hi ${escapeHtml(firstName)},</p>
      <p style="margin:0 0 8px;font-size:16px;line-height:1.6;">
        ${updated ? "Your interview is now booked for:" : "Your interview is confirmed for:"}
      </p>
      <p style="margin:0 0 6px;font-size:20px;line-height:1.3;font-weight:700;color:${INK};">
        ${escapeHtml(whenLabel)} <span style="font-size:14px;font-weight:400;color:#6B675F;">(UK time)</span>
      </p>
      ${durationLabel ? `<p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#6B675F;">${escapeHtml(durationLabel)}</p>` : ""}
      ${joinBlock}
      <p style="margin:0 0 12px;font-size:16px;line-height:1.6;">Add it to your calendar:</p>
      <p style="margin:0 0 28px;">
        <a href="${googleUrl}" style="display:inline-block;background:${INK};color:${PAPER};text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;margin:0 8px 8px 0;">
          Google Calendar
        </a>
        <a href="${icsUrl}" style="display:inline-block;border:1px solid ${INK};color:${INK};text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;">
          Apple / Outlook
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        You can see your interview details any time <a href="${detailsUrl}" style="color:${RUST};font-weight:600;">here</a>.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;">
        If you need to change anything, just reply to this email.
      </p>
      <p style="margin:0;font-size:16px;line-height:1.6;color:${RUST};font-weight:600;">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const interviewCancelled: EmailTemplate = {
  key: "interview-cancelled",
  name: "Interview cancelled",
  description: "Sent to a candidate when an admin cancels their scheduled interview.",
  when: "Triggered when an admin cancels an interview.",
  criticality: "best-effort",
  variables: [
    { name: "fullName", description: "Candidate's full name (first word used).", sample: "Nisarg Shah" },
  ],
  render: (vars) => {
    const fullName = String(vars.fullName ?? "");
    const firstName = fullName.trim().split(/\s+/)[0] || "there";
    const subject = "Your interview has been cancelled";
    const text = [
      `Hi ${firstName},`,
      "",
      "We've had to cancel your scheduled Accqui interview, so any time you'd booked no longer stands. Sorry for the inconvenience.",
      "",
      "We'll be in touch to arrange a new time. If you'd like to reach us in the meantime, just reply to this email.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
      ${emailHeader("Accqui · interviews", RUST)}
      <h1 style="margin:0 0 24px;font-size:30px;line-height:1.1;font-weight:700;color:${INK};">
        Your interview has been cancelled.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">Hi ${escapeHtml(firstName)},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        We&rsquo;ve had to cancel your scheduled Accqui interview, so any time you&rsquo;d booked no longer stands. Sorry for the inconvenience.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;">
        We&rsquo;ll be in touch to arrange a new time. If you&rsquo;d like to reach us in the meantime, just reply to this email.
      </p>
      <p style="margin:0;font-size:16px;line-height:1.6;color:${RUST};font-weight:600;">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const magicLink: EmailTemplate = {
  key: "magic-link",
  name: "Magic-link sign-in",
  description:
    "One-time sign-in link. Click to land at /portal authenticated. Backwards compatible: the magic-link UI was removed but this template still ships for fallback or internal use.",
  when: "Triggered by /auth/signin magic-link request (if re-enabled).",
  criticality: "critical",
  variables: [
    {
      name: "linkUrl",
      description: "Supabase admin/generate_link action_link (one-time use).",
      sample:
        "https://identity-provider.example/verify?token=…&type=magiclink&redirect_to=https://accqui.com/auth/callback?next=/portal",
    },
  ],
  render: (vars) => {
    const linkUrl = String(vars.linkUrl ?? "");
    const subject = "Your Accqui sign-in link";
    const text = [
      "Hi,",
      "",
      "Click the link below to sign in to your Accqui application portal:",
      "",
      linkUrl,
      "",
      "The link is good for a single use. If it expires, just request another from /portal.",
      "If you didn't ask for this, you can safely ignore this email.",
      "",
      "The Accqui team",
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
        If you didn't ask for this link, you can safely ignore this email. Nobody can sign in without it.
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const passwordReset: EmailTemplate = {
  key: "password-reset",
  name: "Password reset",
  description: "Recovery email when a user requests a password reset via /auth/forgot.",
  when: "Triggered by /auth/forgot recovery request.",
  criticality: "critical",
  variables: [
    {
      name: "linkUrl",
      description:
        "Supabase admin/generate_link recovery action_link (one-time use, 1-hour expiry).",
      sample:
        "https://identity-provider.example/verify?token=…&type=recovery&redirect_to=https://accqui.com/auth/reset",
    },
  ],
  render: (vars) => {
    const linkUrl = String(vars.linkUrl ?? "");
    const subject = "Reset your Accqui password";
    const text = [
      "Hi,",
      "",
      "Click the link below to reset your Accqui password:",
      "",
      linkUrl,
      "",
      "The link is good for a single use and expires in an hour. If you didn't ask for this, you can safely ignore this email. Your password won't be changed.",
      "",
      "The Accqui team",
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
        If you didn't ask to reset your password, you can safely ignore this email. Your password won't change.
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const verifyEmail: EmailTemplate = {
  key: "verify-email",
  name: "Confirm your email",
  description: "Confirms a new Accqui account's email address before it can sign in with a password.",
  when: "Triggered by sign-up, and again when an unconfirmed account tries to sign in.",
  criticality: "critical",
  variables: [
    {
      name: "linkUrl",
      description: "Link to accqui.com/auth/verify-email; the one-time code is in the fragment, so it never reaches a server log.",
      sample: "https://accqui.com/auth/verify-email#oobCode=…",
    },
  ],
  render: (vars) => {
    const linkUrl = escapeHtml(String(vars.linkUrl ?? ""));
    const subject = "Confirm your email for Accqui";
    const text = [
      "Hi,",
      "",
      "Confirm your email to finish setting up your Accqui account:",
      "",
      String(vars.linkUrl ?? ""),
      "",
      "If you didn't create an Accqui account, you can safely ignore this email.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · confirm email", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:28px;line-height:1.15;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        Confirm your email.
      </h1>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        One tap and your Accqui account is ready. You can then sign in to Rent Rewards, your rewards and everything else.
      </p>
      <p style="margin:0 0 28px;">
        <a href="${linkUrl}" style="display:inline-block;background:${PLAY_INK};color:${PLAY_PAPER};text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:999px;">
          Confirm my email &rarr;
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Or paste this link into your browser:<br>
        <a href="${linkUrl}" style="color:${PLAY_BLUE};word-break:break-all;text-decoration:underline;">${linkUrl}</a>
      </p>
      <hr style="border:none;height:1px;background:rgba(17,17,17,0.12);margin:28px 0;">
      <p style="margin:0;font-size:13px;line-height:1.6;color:${PLAY_MUTED};">
        If you didn't create an Accqui account, you can safely ignore this email.
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const candidateFeedback: EmailTemplate = {
  key: "candidate-feedback",
  name: "Candidate interview feedback",
  description:
    "Admin-approved, super-admin-sent feedback to a candidate who was not selected after interview. Highly sensitive: only sent after the safety check passes.",
  when:
    "Triggered when a super-admin clicks 'Send' on an approved feedback report.",
  criticality: "best-effort",
  variables: [
    {
      name: "fullName",
      description: "Candidate's full name (we use only the first word).",
      sample: "Nisarg Shah",
    },
    {
      name: "roleAppliedFor",
      description: "Role label, e.g. 'Founding Engineer'.",
      sample: "Founding Engineer",
    },
    {
      name: "strengths",
      description: "Array of bullet points: what stood out.",
      sample: [
        "Clear, structured thinking under pressure.",
        "Strong communication. Your written answers were precise.",
      ],
    },
    {
      name: "improvementAreas",
      description: "Array of bullet points: areas to keep building.",
      sample: [
        "More hands-on experience shipping production systems would strengthen the next conversation.",
      ],
    },
    {
      name: "suggestedNextSteps",
      description: "Array of bullet points: concrete next steps.",
      sample: [
        "Build a small open-source tool you'd want to use yourself and document the decisions.",
      ],
    },
    {
      name: "portalUrl",
      description: "Absolute URL to the candidate's /portal/feedback page.",
      sample: "https://accqui.com/portal/feedback",
    },
  ],
  render: (vars) => {
    const fullName = String(vars.fullName ?? "");
    const roleAppliedFor = String(vars.roleAppliedFor ?? "the role");
    const strengths = Array.isArray(vars.strengths) ? (vars.strengths as string[]) : [];
    const improvementAreas = Array.isArray(vars.improvementAreas)
      ? (vars.improvementAreas as string[])
      : [];
    const suggestedNextSteps = Array.isArray(vars.suggestedNextSteps)
      ? (vars.suggestedNextSteps as string[])
      : [];
    const portalUrl = String(vars.portalUrl ?? "");
    const firstName = fullName.trim().split(/\s+/)[0] || "there";
    const subject = "Thank you for interviewing with Accqui";

    const bullets = (items: string[]) =>
      items.length > 0
        ? items.map((i) => `• ${i}`).join("\n")
        : "• (no specific points were noted)";

    const text = [
      `Hi ${firstName},`,
      "",
      `Thank you again for taking the time to interview with Accqui for ${roleAppliedFor}.`,
      "",
      "After careful review, we won't be moving forward on this occasion.",
      "",
      "We really appreciate the time and effort you put into the process, so we wanted to share some feedback that may be useful for you.",
      "",
      "What stood out:",
      bullets(strengths),
      "",
      "Areas to keep building:",
      bullets(improvementAreas),
      "",
      "Suggested next steps:",
      bullets(suggestedNextSteps),
      "",
      `You can also view your feedback inside your Accqui candidate portal: ${portalUrl}`,
      "",
      "We'd be happy to keep you in mind for future opportunities where there may be a stronger fit.",
      "",
      "Thank you again,",
      "The Accqui team",
    ].join("\n");

    const htmlList = (items: string[]) =>
      items.length > 0
        ? `<ul style="margin:0 0 18px;padding-left:20px;">${items
            .map(
              (i) =>
                `<li style="margin:0 0 6px;font-size:16px;line-height:1.6;color:${INK};">${escapeHtml(i)}</li>`,
            )
            .join("")}</ul>`
        : `<p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${INK};">(no specific points were noted)</p>`;

    const html = `
  <div style="margin:0;padding:0;background:${PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
      ${emailHeader("Accqui · your feedback", RUST)}
      <h1 style="margin:0 0 24px;font-size:28px;line-height:1.15;font-weight:700;color:${INK};">
        Thank you for interviewing with us.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">Hi ${escapeHtml(firstName)},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        Thank you again for taking the time to interview with Accqui for ${escapeHtml(roleAppliedFor)}.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        After careful review, we won't be moving forward on this occasion. We really appreciate the time and effort you put in, so we wanted to share some feedback that may be useful for you.
      </p>
      <p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${RUST};">What stood out</p>
      ${htmlList(strengths)}
      <p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${RUST};">Areas to keep building</p>
      ${htmlList(improvementAreas)}
      <p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${RUST};">Suggested next steps</p>
      ${htmlList(suggestedNextSteps)}
      <p style="margin:0 0 28px;">
        <a href="${portalUrl}" style="display:inline-block;background:${INK};color:${PAPER};text-decoration:none;font-size:16px;font-weight:600;padding:14px 28px;">
          View your feedback &rarr;
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        We'd be happy to keep you in mind for future opportunities where there may be a stronger fit.
      </p>
      <p style="margin:0;font-size:16px;line-height:1.6;color:${RUST};font-weight:600;">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const otpCode: EmailTemplate = {
  key: "otp-code",
  name: "Email verification code (OTP)",
  description:
    "Six-digit one-time code sent during /join/apply Step 1 to verify the applicant's email before account creation.",
  when:
    "Triggered when an applicant enters their email on Step 1 of the join wizard and clicks Verify.",
  criticality: "critical",
  variables: [
    {
      name: "code",
      description: "The 6-digit verification code.",
      sample: "428193",
    },
    {
      name: "expiresMinutes",
      description: "Minutes until the code expires (default 10).",
      sample: 10,
    },
  ],
  render: (vars) => {
    const code = String(vars.code ?? "");
    const expiresMinutes = String(vars.expiresMinutes ?? "10");
    const subject = `Your Accqui verification code: ${code}`;
    const text = [
      "Hi,",
      "",
      `Your Accqui verification code is: ${code}`,
      "",
      `Enter it on the application page to confirm your email. The code expires in ${expiresMinutes} minutes.`,
      "",
      "If you didn't request this, you can safely ignore this email. Nobody can verify the account without it.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · verify your email", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:24px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        Verify your email.
      </h1>
      <p style="margin:0 0 24px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Enter this 6-digit code on the application page to confirm your email:
      </p>
      <div style="margin:0 0 28px;padding:24px 0;text-align:center;background:#ffffff;border:1px solid rgba(17,17,17,0.10);border-radius:12px;">
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:40px;font-weight:700;letter-spacing:12px;color:${PLAY_INK};line-height:1;">
          ${code}
        </div>
      </div>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        This code expires in ${expiresMinutes} minutes. You can request another from the application page if it does.
      </p>
      <hr style="border:none;height:1px;background:rgba(17,17,17,0.12);margin:28px 0;">
      <p style="margin:0;font-size:13px;line-height:1.6;color:${PLAY_MUTED};">
        If you didn't request this code, you can safely ignore this email. Nobody can verify the account without it.
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const adminInvite: EmailTemplate = {
  key: "admin-invite",
  name: "Admin invitation",
  description:
    "Sent when a super-admin invites someone to become an admin. The link expires in 7 days and is one-time-use.",
  when: "Triggered from /admin/team or /admin/settings when a super-admin clicks 'Invite admin'.",
  criticality: "critical",
  variables: [
    {
      name: "inviterName",
      description: "Display name of the super-admin who sent the invite.",
      sample: "Ola",
    },
    {
      name: "acceptUrl",
      description: "Absolute URL to the accept-invite page, includes the one-time token.",
      sample: "https://accqui.com/accept-invite/k4f3p9-very-long-random-token",
    },
    {
      name: "expiresInDays",
      description: "Days until the invite expires (default 7).",
      sample: 7,
    },
  ],
  render: (vars) => {
    const inviterName = String(vars.inviterName ?? "Accqui");
    const acceptUrl = String(vars.acceptUrl ?? "");
    const expiresInDays = String(vars.expiresInDays ?? "7");
    const subject = "You're invited to be an admin at Accqui";
    const text = [
      "Hi,",
      "",
      `${inviterName} has invited you to be an admin at Accqui.`,
      "",
      "Admins can review applications, run interviews, and help shape who joins the team. It's a real responsibility, and one we're glad to share with you.",
      "",
      "Click here to accept the invite and set up your account:",
      acceptUrl,
      "",
      `The invite expires in ${expiresInDays} days. If you didn't expect this, you can safely ignore it.`,
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · admin invitation", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        You&rsquo;ve been invited to be an admin.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Hi,
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        <strong>${escapeHtml(inviterName)}</strong> has invited you to be an admin at Accqui.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Admins can review applications, run interviews, and help shape who joins the team. It&rsquo;s a real responsibility, and one we&rsquo;re glad to share with you.
      </p>
      <p style="margin:0 0 28px;">
        <a href="${acceptUrl}" style="display:inline-block;background:${PLAY_INK};color:${PLAY_PAPER};text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:999px;">
          Accept the invite &rarr;
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Or paste this link into your browser:<br>
        <a href="${acceptUrl}" style="color:${PLAY_BLUE};word-break:break-all;text-decoration:underline;">${acceptUrl}</a>
      </p>
      <hr style="border:none;height:1px;background:rgba(17,17,17,0.12);margin:28px 0;">
      <p style="margin:0;font-size:13px;line-height:1.6;color:${PLAY_MUTED};">
        The invite expires in ${expiresInDays} days. If you didn&rsquo;t expect this, you can safely ignore it.
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const welcomeTempPassword: EmailTemplate = {
  key: "welcome-temp-password",
  name: "Welcome + temporary password",
  description:
    "Sent right after an applicant successfully verifies their email on /join/apply Step 1. Thanks them, hands them a temporary password to sign in with later, and tells them their progress will be saved.",
  when: "Triggered automatically when verifyOtpAction succeeds for a NEW user.",
  criticality: "critical",
  variables: [
    {
      name: "fullName",
      description: "Applicant's full name (we use only the first word).",
      sample: "Nisarg",
    },
    {
      name: "tempPassword",
      description: "Auto-generated 16-char temporary password.",
      sample: "Kx7-mPa2-Qv8-rT3z",
    },
    {
      name: "signInUrl",
      description: "Absolute URL to the sign-in page.",
      sample: "https://accqui.com/auth/signin",
    },
  ],
  render: (vars) => {
    const fullName = String(vars.fullName ?? "");
    const firstName = fullName.trim().split(/\s+/)[0] || "there";
    const tempPassword = String(vars.tempPassword ?? "");
    const signInUrl = String(vars.signInUrl ?? "https://accqui.com/auth/signin");
    const subject = "Welcome to Accqui, your temporary password";
    const text = [
      `Hi ${firstName},`,
      "",
      "Thank you for verifying your email. You're now set up to apply to Accqui.",
      "",
      "Your application is being saved as you go. If you leave and come back later, just sign in and we'll pick up exactly where you left off. Nothing lost.",
      "",
      "Here's a temporary password so you can sign in any time:",
      "",
      `  ${tempPassword}`,
      "",
      "We recommend changing it from /portal/settings once you're signed in.",
      "",
      `Sign in here: ${signInUrl}`,
      "",
      "Looking forward to reading your application.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · welcome", PLAY_BLUE)}

      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        Welcome, ${escapeHtml(firstName)}.
      </h1>

      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Thank you for verifying your email. You&rsquo;re now set up to apply to Accqui.
      </p>

      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Your application is being saved as you go. If you leave and come back later, just sign in and we&rsquo;ll pick up <strong>exactly where you left off</strong>. Nothing lost.
      </p>

      <div style="margin:0 0 18px;padding:14px 18px;background:#ffffff;border:1px solid rgba(17,17,17,0.10);border-radius:12px;">
        <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${PLAY_MUTED};">
          Your temporary password
        </p>
        <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:17px;font-weight:700;letter-spacing:0.04em;color:${PLAY_INK};word-break:break-all;">
          ${escapeHtml(tempPassword)}
        </p>
      </div>
      <p style="margin:0 0 28px;font-size:13px;line-height:1.6;color:${PLAY_MUTED};">
        We recommend changing it from /portal/settings once you&rsquo;re signed in.
      </p>

      <p style="margin:0 0 28px;">
        <a href="${signInUrl}" style="display:inline-block;background:${PLAY_INK};color:${PLAY_PAPER};text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:999px;">
          Sign in &rarr;
        </a>
      </p>

      <hr style="border:none;height:1px;background:rgba(17,17,17,0.12);margin:28px 0;">

      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_INK};">
        Looking forward to reading your application.<br>
        <span style="color:${PLAY_MUTED};">The Accqui team</span>
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const waitlistWelcome: EmailTemplate = {
  key: "waitlist-welcome",
  name: "Waitlist welcome",
  description:
    "Confirmation sent when someone joins the waitlist. Leads with what Accqui is for (rent that gives something back), then what happens next. A giveaway entrant also gets the two steps that complete their entry. No product-capability claims beyond what /waitlist already says.",
  when:
    "Triggered by joinWaitlistAction after a fresh waitlist insert, or when an existing member completes a giveaway entry. Not re-sent for a plain duplicate signup. Admins can also send it from /admin/waitlist.",
  criticality: "best-effort",
  variables: [
    {
      name: "firstName",
      description: "First name if we have one (the caller passes the full name; only the first word is used). Empty falls back to a plain greeting.",
      sample: "Priya",
    },
    {
      name: "giveaway",
      description: "true when the person entered the Instagram giveaway; adds the two steps that complete the entry.",
      sample: true,
    },
    {
      name: "instagramHandle",
      description: "The entrant's Instagram handle without the @ (giveaway entries only).",
      sample: "priya.rents",
    },
    {
      name: "instagramAccount",
      description: "Accqui's Instagram handle, with the @.",
      sample: "@accqui.ai",
    },
    {
      name: "instagramUrl",
      description: "Absolute URL to Accqui's Instagram profile.",
      sample: "https://instagram.com/accqui.ai",
    },
    {
      name: "waitlistUrl",
      description: "Absolute URL to the /waitlist page (giveaway entry).",
      sample: "https://accqui.com/waitlist",
    },
  ],
  render: (vars) => {
    const firstName = String(vars.firstName ?? "").trim().split(/\s+/)[0] || "";
    const greeting = firstName ? `Hi ${firstName},` : "Hi,";
    const giveaway = vars.giveaway === true || vars.giveaway === "true";
    const handle = String(vars.instagramHandle ?? "").replace(/^@+/, "").trim();
    const account = String(vars.instagramAccount ?? "@accqui.ai");
    const instagramUrl = String(vars.instagramUrl ?? "https://instagram.com/accqui.ai");
    const waitlistUrl = String(vars.waitlistUrl ?? "https://accqui.com/waitlist");

    const subject = giveaway
      ? "You're on the Accqui waitlist, and in the draw"
      : "You're on the Accqui waitlist";

    const giveawayText = giveaway
      ? [
          "YOUR GIVEAWAY ENTRY",
          handle ? `We've got your entry as @${handle}.` : "We've got your entry.",
          "Two quick things complete it:",
          `1. Follow ${account} on Instagram: ${instagramUrl}`,
          "2. Tag 2 people in the giveaway-post comments.",
          "We check the follow before the draw, so until then your entry shows as pending. Concert, venue and date details are in the official draw terms.",
        ]
      : [
          "THE GIVEAWAY",
          "Want a shot at our Diljit Dosanjh ticket giveaway? Enter the draw from the waitlist page:",
          waitlistUrl,
        ];

    const text = [
      "YOU PAY YOUR LANDLORD EVERY MONTH. WHO PAYS YOU BACK?",
      "Accqui does.",
      "",
      greeting,
      "",
      "You're on the Accqui waitlist. Thank you. Here's what you've joined:",
      "",
      "Rent is the biggest bill most of us pay, and nothing comes back. We're building Accqui so it does: cashback, rewards and benefits earned from the rent you already pay.",
      "",
      "- Get something back: cashback, rewards and benefits from the rent you already pay.",
      "- Know more before you rent: renter reviews of landlords, agents, homes and areas.",
      "- Protect yourself while you rent: deposit and move-in tools, built for renters.",
      "",
      "Same rent. More back.",
      "",
      ...giveawayText,
      "",
      "WHAT HAPPENS NEXT",
      "We'll email you when early access opens. Between now and then, we write when something real happens, not weekly.",
      "",
      "Want off the list? Reply to this email and we'll remove you.",
      "",
      "Nojendra Ola",
      "Accqui",
    ].join("\n");

    const para = (inner: string, extra = "") =>
      `<p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};${extra}">${inner}</p>`;
    const point = (title: string, body: string) => `
        <tr>
          <td style="padding:0 0 12px;">
            <div style="padding:14px 16px;border-radius:14px;background:#ffffff;border:1px solid #e6e6ea;">
              <div style="font-size:15px;font-weight:800;letter-spacing:-0.01em;color:${PLAY_INK};margin:0 0 3px;">${title}</div>
              <div style="font-size:14px;line-height:1.5;color:${PLAY_MUTED};">${body}</div>
            </div>
          </td>
        </tr>`;
    const button = (href: string, label: string) => `
      <p style="margin:0 0 28px;">
        <a href="${href}" style="display:inline-block;background:${PLAY_BLUE};color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:999px;">
          ${label} &rarr;
        </a>
      </p>`;

    const giveawayHtml = giveaway
      ? `
      <div style="margin:0 0 28px;padding:20px 20px 8px;border-radius:18px;background:#111111;color:#ffffff;">
        <div style="font-size:11px;font-weight:800;letter-spacing:0.22em;text-transform:uppercase;color:#c6f24e;margin:0 0 10px;">Your giveaway entry</div>
        <p style="margin:0 0 14px;font-size:16px;line-height:1.6;color:#ffffff;">
          ${handle ? `We&rsquo;ve got your entry as <strong>@${escapeHtml(handle)}</strong>.` : "We&rsquo;ve got your entry."} Two quick things complete it:
        </p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
          <tr>
            <td style="padding:0 0 10px;font-size:15px;line-height:1.5;color:#ffffff;">
              <span style="display:inline-block;width:24px;height:24px;line-height:24px;text-align:center;border-radius:12px;background:#c6f24e;color:#111111;font-weight:800;font-size:12px;margin-right:10px;">1</span>
              Follow <a href="${instagramUrl}" style="color:#c6f24e;font-weight:700;">${escapeHtml(account)}</a> on Instagram
            </td>
          </tr>
          <tr>
            <td style="padding:0 0 16px;font-size:15px;line-height:1.5;color:#ffffff;">
              <span style="display:inline-block;width:24px;height:24px;line-height:24px;text-align:center;border-radius:12px;background:#c6f24e;color:#111111;font-weight:800;font-size:12px;margin-right:10px;">2</span>
              Tag 2 people in the giveaway-post comments
            </td>
          </tr>
        </table>
        <p style="margin:0 0 16px;">
          <a href="${instagramUrl}" style="display:inline-block;background:#c6f24e;color:#111111;text-decoration:none;font-size:15px;font-weight:700;padding:12px 24px;border-radius:999px;">Open Instagram &rarr;</a>
        </p>
        <p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:rgba(255,255,255,0.7);">
          We check the follow before the draw, so until then your entry shows as pending. Concert, venue and date details are in the official draw terms.
        </p>
      </div>`
      : `
      <div style="margin:0 0 28px;padding:20px;border-radius:18px;background:#ffffff;border:1px solid #e6e6ea;">
        <div style="font-size:11px;font-weight:800;letter-spacing:0.22em;text-transform:uppercase;color:${PLAY_BLUE};margin:0 0 8px;">The giveaway</div>
        <p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
          Want a shot at our Diljit Dosanjh ticket giveaway? Enter the draw from the waitlist page.
        </p>
        ${button(waitlistUrl, "Enter the giveaway")}
      </div>`;

    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · waitlist", PLAY_BLUE)}
      <h1 style="margin:0 0 6px;font-size:26px;line-height:1.08;font-weight:800;letter-spacing:-0.02em;text-transform:uppercase;color:${PLAY_INK};">
        You pay your landlord every month.<br/>Who pays you back?
      </h1>
      <p style="margin:0 0 28px;font-size:26px;line-height:1.1;font-weight:800;letter-spacing:-0.02em;color:${PLAY_BLUE};">
        Accqui does.
      </p>
      ${para(escapeHtml(greeting))}
      ${para("You&rsquo;re on the Accqui waitlist. Thank you. Here&rsquo;s what you&rsquo;ve joined:")}
      ${para("Rent is the biggest bill most of us pay, and nothing comes back. We&rsquo;re building Accqui so it does: cashback, rewards and benefits earned from the rent you already pay.")}
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 10px;">
        ${point("Get something back", "Cashback, rewards and benefits from the rent you already pay.")}
        ${point("Know more before you rent", "Renter reviews of landlords, agents, homes and areas.")}
        ${point("Protect yourself while you rent", "Deposit and move-in tools, built for renters.")}
      </table>
      <p style="margin:0 0 28px;font-size:20px;line-height:1.2;font-weight:800;letter-spacing:-0.01em;color:${PLAY_INK};">
        Same rent. More back.
      </p>
      ${giveawayHtml}
      <div style="font-size:11px;font-weight:800;letter-spacing:0.22em;text-transform:uppercase;color:${PLAY_MUTED};margin:0 0 8px;">What happens next</div>
      ${para("We&rsquo;ll email you when early access opens. Between now and then, we write when something real happens, not weekly.")}
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Want off the list? Reply to this email and we&rsquo;ll remove you.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Nojendra Ola<br/>Accqui
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const rentingReviewThanks: EmailTemplate = {
  key: "renting-review-thanks",
  name: "Renting review thanks",
  description:
    "Warm thank-you sent to someone who shares their renting story through the waitlist review flow. Confirms their giveaway entry and reassures them their name stays private and the review is shown anonymously.",
  when:
    "Triggered by submitRentingReview after a review is saved (best-effort; sent to the email left with the review).",
  criticality: "best-effort",
  variables: [
    {
      name: "firstName",
      description:
        "Reviewer's name (we use only the first word; the caller passes the full contact name).",
      sample: "Priya",
    },
  ],
  render: (vars) => {
    const firstName = String(vars.firstName ?? "").trim().split(/\s+/)[0] || "there";
    const subject = "Thank you for sharing your story, you're in the draw";
    const text = [
      `Hi ${firstName},`,
      "",
      "Thank you for sharing your renting story with us. It takes something to put into words what renting has really been like, and we're grateful you did.",
      "",
      "We're listening to renters first, and building from your experience. What you told us goes straight into how we shape what comes next.",
      "",
      "You're now entered in the Diljit Dosanjh ticket giveaway. If you win, we'll email you directly.",
      "",
      "One thing we want you to know: your name stays private. Your review is shown anonymously, so your words can help other renters without your identity attached.",
      "",
      "Thank you again for trusting us with your story.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · your story", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        Thank you for sharing your story.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">Hi ${escapeHtml(firstName)},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Thank you for sharing your renting story with us. It takes something to put into words what renting has really been like, and we&rsquo;re grateful you did.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        We&rsquo;re listening to renters first, and building from your experience. What you told us goes straight into how we shape what comes next.
      </p>
      <div style="margin:0 0 18px;padding:16px 18px;background:#ffffff;border:1px solid rgba(17,17,17,0.10);border-radius:12px;">
        <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${PLAY_MUTED};">
          You&rsquo;re in the draw
        </p>
        <p style="margin:0;font-size:16px;line-height:1.6;color:${PLAY_INK};">
          You&rsquo;re now entered in the Diljit Dosanjh ticket giveaway. If you win, we&rsquo;ll email you directly.
        </p>
      </div>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        One thing we want you to know: your name stays private. Your review is shown anonymously, so your words can help other renters without your identity attached.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Thank you again for trusting us with your story.<br>
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const applicationFollowUp: EmailTemplate = {
  key: "application-follow-up",
  name: "Application follow-up",
  description:
    "Professional nudge to a draft applicant: their progress is saved, finishing takes only a few minutes, applications are closing soon, and with their CV to hand they can resume where they left off. Sent manually by an admin. Never implies failure or blame.",
  when:
    "Sent manually by an admin from /admin/applications/in-progress for a draft application that has an email on file. Never automated.",
  criticality: "best-effort",
  variables: [
    {
      name: "firstName",
      description: "Applicant's first name (we use only the first word of full_name).",
      sample: "Nisarg",
    },
    {
      name: "resumeUrl",
      description: "Absolute URL the applicant returns to so they can sign in and continue.",
      sample: "https://accqui.com/portal",
    },
  ],
  render: (vars) => {
    const firstName = String(vars.firstName ?? "").trim() || "there";
    const resumeUrl = String(vars.resumeUrl ?? "https://accqui.com/portal");
    const subject = "Completing your Accqui application (closing soon)";
    const text = [
      `Dear ${firstName},`,
      "",
      "Thank you for starting your application to Accqui. Your progress has been saved, and you are only a few minutes away from completing it.",
      "",
      "We will be closing applications shortly, so we would encourage you to finish yours while there is still time. If you have your CV to hand, you can resume exactly where you left off and submit in just a couple of minutes.",
      "",
      "Continue your application:",
      resumeUrl,
      "",
      "If you have any questions, or run into any difficulty, simply reply to this email and we will be glad to help.",
      "",
      "With best wishes,",
      "The Accqui Team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · your application", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        You&rsquo;re almost there.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">Dear ${escapeHtml(firstName)},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Thank you for starting your application to Accqui. Your progress has been saved, and you are only a few minutes away from completing it.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        We will be <strong>closing applications shortly</strong>, so we would encourage you to finish yours while there is still time. If you have your CV to hand, you can resume exactly where you left off and submit in just a couple of minutes.
      </p>
      <p style="margin:0 0 28px;">
        <a href="${resumeUrl}" style="display:inline-block;background:${PLAY_INK};color:${PLAY_PAPER};text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:999px;">
          Continue your application &rarr;
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Or paste this link into your browser:<br>
        <a href="${resumeUrl}" style="color:${PLAY_BLUE};word-break:break-all;text-decoration:underline;">${resumeUrl}</a>
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        If you have any questions, or run into any difficulty, simply reply to this email and we will be glad to help.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        With best wishes,<br>
        The Accqui Team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

/**
 * The only email the Events booking service sends.
 *
 * ── WHAT IT DELIBERATELY DOES NOT CONTAIN ──────────────────────────────────
 * Each QR image is an issued ticket and is intentionally delivered to the
 * checkout email as a CID attachment. References remain underneath as a door
 * fallback. The raw signed credential never appears in the message copy.
 *
 * The subject is prefixed [TEST] outside production, because every ticket this
 * system can currently issue is signed with a development key and is not valid
 * for entry. `environmentLabel` is supplied by the caller rather than read
 * here, so a template preview cannot claim an environment it is not in.
 *
 * Refunds and cancellations are not a feature: the message says where to write
 * and promises no eligibility or timeline (DECISIONS.md).
 */
const eventsTickets: EmailTemplate = {
  key: "events-tickets",
  name: "Event tickets",
  description:
    "Confirms payment and delivers one scannable QR code for every issued Accqui event ticket.",
  when:
    "Sent by the Events booking service's delivery worker after tickets are issued for a paid order. "
    + "No customer session is involved; the recipient was verified at checkout.",
  criticality: "best-effort",
  // The body tells the reader to email support@accqui.com about this booking, or a
  // refund or cancellation. Replies must land there rather than in the general
  // mailbox, so someone hitting Reply reaches the address the message named.
  replyTo: "support@accqui.com",
  variables: [
    { name: "attendeeName", description: "Name entered by the buyer at checkout.", sample: "Ola" },
    { name: "eventTitle", description: "The event's title.", sample: "Leicester Jazz Nights: Opening Set" },
    { name: "eventWhen", description: "When it starts, already formatted.", sample: "Fri, 20 Nov 2026 19:00:00 GMT" },
    { name: "eventEnds", description: "When it ends, already formatted.", sample: "Sat, 21 Nov 2026 00:00:00 GMT" },
    { name: "venueName", description: "Where it is.", sample: "The Cookie" },
    { name: "venueAddress", description: "Venue street address.", sample: "1 Example Street" },
    { name: "venueCity", description: "Venue city.", sample: "Leeds" },
    { name: "ticketCount", description: "How many tickets.", sample: 2 },
    { name: "ticketReferences", description: "The short reference printed on each ticket.", sample: ["C1AE9-ADE1C", "FFA0A-37E58"] },
    { name: "ticketQrs", description: "CID references for QR images attached by the trusted delivery route.", sample: [{ reference: "C1AE9-ADE1C", contentId: "accqui-ticket-1" }] },
    { name: "ticketUrl", description: "My tickets for members, or the public event page for guests.", sample: "https://accqui.com/events/example" },
    { name: "isGuest", description: "Whether checkout was completed without an account.", sample: true },
    { name: "amountPaid", description: "The final amount paid, already formatted.", sample: "£18.00" },
    { name: "orderReference", description: "The order id, for support.", sample: "02deb7e9-3d2d-4b8d-b20e-9e092bd87351" },
    { name: "supportEmail", description: "Where to write about this booking.", sample: "support@accqui.com" },
    { name: "environmentLabel", description: 'Empty in production; "[TEST] " elsewhere.', sample: "[TEST] " },
  ],
  render: (vars) => {
    const attendee = String(vars.attendeeName ?? "").trim();
    const title = String(vars.eventTitle ?? "your event");
    const when = String(vars.eventWhen ?? "");
    const venue = [vars.venueName, vars.venueAddress, vars.venueCity]
      .map((value) => String(value ?? "").trim()).filter(Boolean).join(", ");
    const url = String(vars.ticketUrl ?? vars.myTicketsUrl ?? "https://accqui.com/events");
    const amountPaid = String(vars.amountPaid ?? "");
    const order = String(vars.orderReference ?? "");
    const support = String(vars.supportEmail ?? "support@accqui.com");
    const prefix = String(vars.environmentLabel ?? "");
    const references = Array.isArray(vars.ticketReferences)
      ? vars.ticketReferences.map((r) => String(r))
      : [];
    const qrs = Array.isArray(vars.ticketQrs)
      ? vars.ticketQrs.flatMap((value) => {
          if (!value || typeof value !== "object") return [];
          const record = value as Record<string, unknown>;
          const reference = String(record.reference ?? "");
          const contentId = String(record.contentId ?? "");
          return reference && /^accqui-ticket-\d+$/.test(contentId) ? [{ reference, contentId }] : [];
        })
      : [];
    const count = Number(vars.ticketCount ?? references.length) || references.length;
    const noun = count === 1 ? "ticket" : "tickets";

    const subject = `${prefix}Booking confirmed — ${title}`;
    const text = [
      attendee ? `Hi ${attendee},` : "Hi,",
      "",
      `Your ${noun} for ${title} ${count === 1 ? "is" : "are"} ready.`,
      "",
      when ? `Date and start time: ${when}` : "",
      venue ? `Location: ${venue}` : "",
      amountPaid ? `Stripe payment confirmed: ${amountPaid}` : "Payment confirmed by Stripe.",
      "",
      "Your QR ticket images are attached to this email. Show one QR per attendee at the door.",
      ...(references.length ? ["Ticket references:", ...references.map((r) => `  ${r}`), ""] : []),
      "",
      `Event details: ${url}`,
      "",
      order ? `Order reference: ${order}` : "",
      "",
      `Questions about this booking, or a refund or cancellation request? Email ${support}.`,
      "",
      "The Accqui team",
    ].filter((line) => line !== "" || true).join("\n");

    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · your tickets", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        ${escapeHtml(title)}
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        ${attendee ? `Hi ${escapeHtml(attendee)}, your` : `Your`} ${noun} ${count === 1 ? "is" : "are"} ready.
      </p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;border:1px solid #E4E0D8;border-radius:12px;">
        <tr><td style="padding:16px 18px;font-size:15px;line-height:1.7;color:${PLAY_INK};">
          ${when ? `<div><b>Date &amp; start time</b> &nbsp;${escapeHtml(when)}</div>` : ""}
          ${venue ? `<div><b>Location</b> &nbsp;${escapeHtml(venue)}</div>` : ""}
          <div><b>Payment</b> &nbsp;Stripe confirmed${amountPaid ? ` · ${escapeHtml(amountPaid)}` : ""}</div>
        </td></tr>
      </table>
      ${qrs.map((qr, index) => `<div style="margin:0 0 22px;padding:20px;text-align:center;background:#fff;border:1px solid #E4E0D8;border-radius:12px;">
        <div style="font-size:13px;font-weight:700;margin-bottom:12px;">Ticket ${index + 1} of ${qrs.length}</div>
        <img src="cid:${escapeHtml(qr.contentId)}" width="240" height="240" alt="QR code for ticket ${escapeHtml(qr.reference)}" style="display:block;width:240px;height:240px;margin:0 auto 10px;" />
        <div style="font-size:13px;color:${PLAY_MUTED};">Reference ${escapeHtml(qr.reference)}</div>
      </div>`).join("")}
      <p style="margin:0 0 28px;">
        <a href="${escapeHtml(url)}" style="display:inline-block;background:${PLAY_BLUE};color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 22px;border-radius:10px;">
          View event details
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Show one QR code per attendee at the door. The reference beneath each code is the check-in fallback.
      </p>
      ${order ? `<p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:${PLAY_MUTED};">Order reference: ${escapeHtml(order)}</p>` : ""}
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Questions about this booking, or a refund or cancellation request? Email
        <a href="mailto:${escapeHtml(support)}" style="color:${PLAY_BLUE};">${escapeHtml(support)}</a>.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

type OfferVoucherLogo = { url: string; width: number; height: number };
type OfferVoucherVar = { code: string; partnerName: string; offerTitle: string; validUntil: string; where: string; terms: string; when?: string; conditions?: string; website?: string; logo?: OfferVoucherLogo };

/** Only Accqui's own copies of partner logos: PNG, because Gmail and Outlook do not show SVG. */
const PARTNER_LOGO_URL = /^https:\/\/accqui\.com\/partner-logos\/[a-z0-9-]+\.png$/;

function offerVoucherLogo(value: unknown): OfferVoucherLogo | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { url, width, height } = value as Record<string, unknown>;
  const size = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 4000;
  return typeof url === "string" && PARTNER_LOGO_URL.test(url) && size(width) && size(height) ? { url, width, height } : undefined;
}

/** Scales a logo down to fit a box, never up. Outlook needs the result as width and height attributes. */
function fitLogo(logo: OfferVoucherLogo, maxWidth: number, maxHeight: number): { width: number; height: number } {
  const scale = Math.min(maxWidth / logo.width, maxHeight / logo.height, 1);
  return { width: Math.max(1, Math.round(logo.width * scale)), height: Math.max(1, Math.round(logo.height * scale)) };
}

function offerVoucherList(value: unknown): OfferVoucherVar[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    const code = String(record.code ?? "");
    if (!/^ACV-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/.test(code)) return [];
    const website = String(record.website ?? "");
    const when = String(record.when ?? "").trim();
    const conditions = String(record.conditions ?? "").trim();
    const logo = offerVoucherLogo(record.logo);
    return [{
      code,
      partnerName: String(record.partnerName ?? ""),
      offerTitle: String(record.offerTitle ?? ""),
      validUntil: String(record.validUntil ?? ""),
      where: String(record.where ?? ""),
      terms: String(record.terms ?? ""),
      ...(when ? { when } : {}),
      ...(conditions ? { conditions } : {}),
      ...(website.startsWith("https://") ? { website } : {}),
      ...(logo ? { logo } : {}),
    }];
  });
}

const PASS_LABEL = "font-size:11px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:#7A7F8A;";

const offerVouchers: EmailTemplate = {
  key: "offer-vouchers",
  name: "Partner offer vouchers",
  description:
    "Sends the Accqui boarding-pass vouchers a person was given at the offers desk, with where to redeem each one and its terms.",
  when:
    "Sent by the offers desk the moment staff save a person, or add an offer to them, but only when an email address was given "
    + "and the person agreed to receive their voucher by email.",
  criticality: "best-effort",
  replyTo: "support@accqui.com",
  variables: [
    { name: "recipientName", description: "The name given at the desk, if any.", sample: "Ola" },
    { name: "recipientEmail", description: "The address this email goes to, used to sign in to Rent Rewards.", sample: "ola@example.com" },
    { name: "vouchers", description: "One boarding pass per offer given.", sample: [{ code: "ACV-7K3P2Q", partnerName: "UYARE", offerTitle: "25% off", validUntil: "26 October 2026", where: "UYARE, Victoria Gate, 3rd Floor, George Street, Leeds LS2 7AU", terms: "Sunday to Thursday. The business confirms eligible items. Limited to 30 people. Valid until 26 October 2026.", when: "Sunday to Thursday", conditions: "The business confirms eligible items.", website: "https://uyare.co.uk/", logo: { url: "https://accqui.com/partner-logos/uyare.png", width: 183, height: 84 } }] },
    { name: "portalUrl", description: "Where the vouchers also appear once signed in.", sample: "https://accqui.com/app" },
    { name: "retentionNote", description: "How long the details are kept.", sample: "We keep your details for 12 months from the day you gave them to us." },
    { name: "supportEmail", description: "Where to write about a voucher.", sample: "support@accqui.com" },
  ],
  render: (vars) => {
    const name = String(vars.recipientName ?? "").trim();
    const email = String(vars.recipientEmail ?? "").trim();
    const vouchers = offerVoucherList(vars.vouchers);
    const portal = String(vars.portalUrl ?? "https://accqui.com/app");
    const retention = String(vars.retentionNote ?? "");
    const support = String(vars.supportEmail ?? "support@accqui.com");
    const first = vouchers[0];
    const subject = vouchers.length === 1 && first
      ? `You've won: ${first.offerTitle} at ${first.partnerName}`
      : `You've won ${vouchers.length} Accqui partner offers`;

    const text = [
      name ? `Hi ${name},` : "Hi,",
      "",
      vouchers.length === 1 ? "Here is the Accqui voucher you won." : `Here are the ${vouchers.length} Accqui vouchers you won.`,
      "",
      ...vouchers.flatMap((v) => [
        `${v.partnerName}: ${v.offerTitle}`,
        `  Voucher no. ${v.code} · valid until ${v.validUntil}`,
        ...(v.when ? [`  When: ${v.when}`] : []),
        ...(v.conditions ? [`  Conditions: ${v.conditions}`] : []),
        `  Where: ${v.where}`,
        `  Terms: ${v.terms}`,
        "",
      ]),
      "Present this pass, on paper or in this email, and mention Accqui before you pay.",
      "",
      `Your vouchers are also in your Rent Rewards portal. Sign in or join free at ${portal}${email ? ` with ${email}` : ""} to see them.`,
      "",
      retention,
      `Questions about a voucher? Email ${support}.`,
      "",
      "The Accqui team",
    ].join("\n");

    const passes = vouchers.map((v) => {
      const logo = v.logo ? { url: v.logo.url, ...fitLogo(v.logo, 120, 48) } : undefined;
      return `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 22px;background:#ffffff;border:1px solid #E4E0D8;border-radius:16px;">
        <tr><td style="padding:16px 20px;border-bottom:1px solid #E4E0D8;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td style="line-height:0;font-size:0;"><img src="${VOUCHER_LOCKUP_ON_WHITE_URL}" alt="Accqui" width="112" height="35" style="width:112px;height:35px;border:0;outline:none;text-decoration:none;" /></td>
            <td align="right" style="font-size:12px;font-weight:800;letter-spacing:0.14em;color:${PLAY_INK};">BOARDING PASS &#9992;</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:18px 20px 6px;">
          <div style="${PASS_LABEL}">Pass</div>
          <div style="font-size:15px;font-weight:700;margin:2px 0 14px;color:${PLAY_INK};">RENT REWARDS</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td valign="bottom" style="width:40%;">
              <div style="${PASS_LABEL}">From</div>
              <div style="font-size:30px;font-weight:800;line-height:1.1;color:${PLAY_INK};">ACV</div>
              <div style="font-size:12px;color:${PLAY_MUTED};">ACCQUI</div>
            </td>
            <td valign="middle" align="center" style="width:20%;font-size:22px;color:${PLAY_INK};">&#9992;</td>
            <td valign="bottom" align="right" style="width:40%;">
              <div style="${PASS_LABEL}">To</div>
              ${logo ? `<div style="margin:6px 0 6px;line-height:0;font-size:0;"><img src="${escapeHtml(logo.url)}" alt="" width="${logo.width}" height="${logo.height}" style="width:${logo.width}px;height:${logo.height}px;border:0;outline:none;text-decoration:none;" /></div>` : ""}
              <div style="font-size:18px;font-weight:800;line-height:1.2;color:${PLAY_INK};">${escapeHtml(v.partnerName)}</div>
              <div style="font-size:12px;color:${PLAY_MUTED};">PARTNER BRAND</div>
            </td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:14px 20px 4px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td valign="top" style="width:50%;padding:0 8px 12px 0;"><div style="${PASS_LABEL}">Discount</div><div style="font-size:16px;font-weight:800;color:${PLAY_INK};">${escapeHtml(v.offerTitle)}</div></td>
              <td valign="top" style="width:50%;padding:0 0 12px 8px;"><div style="${PASS_LABEL}">Valid until</div><div style="font-size:16px;font-weight:700;color:${PLAY_INK};">${escapeHtml(v.validUntil)}</div></td>
            </tr>
            <tr>
              <td valign="top" style="width:50%;padding:0 8px 12px 0;"><div style="${PASS_LABEL}">Voucher no.</div><div style="font-size:18px;font-weight:800;letter-spacing:0.06em;font-family:Menlo,Consolas,monospace;color:${PLAY_INK};">${escapeHtml(v.code)}</div></td>
              <td valign="top" style="width:50%;padding:0 0 12px 8px;"><div style="${PASS_LABEL}">Class</div><div style="font-size:16px;font-weight:700;color:${PLAY_INK};">FIRST CLASS</div></td>
            </tr>
          </table>
        </td></tr>
        <tr><td style="padding:4px 20px 18px;">
          ${v.when ? `<p style="margin:0 0 8px;font-size:14px;line-height:1.55;color:${PLAY_INK};"><b>When:</b> ${escapeHtml(v.when)}</p>` : ""}
          ${v.conditions ? `<p style="margin:0 0 8px;font-size:14px;line-height:1.55;color:${PLAY_INK};"><b>Conditions:</b> ${escapeHtml(v.conditions)}</p>` : ""}
          <p style="margin:0 0 8px;font-size:14px;line-height:1.55;color:${PLAY_INK};"><b>Where:</b> ${escapeHtml(v.where)}${v.website ? ` · <a href="${escapeHtml(v.website)}" style="color:${PLAY_BLUE};">website</a>` : ""}</p>
          <p style="margin:0;font-size:12px;line-height:1.55;color:${PLAY_MUTED};"><b>Terms:</b> ${escapeHtml(v.terms)}</p>
        </td></tr>
      </table>`;
    }).join("");

    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:44px 22px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · Rent Rewards", PLAY_BLUE, VOUCHER_LOCKUP_ON_WHITE_URL)}
      <h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        ${vouchers.length === 1 ? "You've won a partner offer" : `You've won ${vouchers.length} partner offers`}
      </h1>
      <p style="margin:0 0 22px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        ${name ? `Hi ${escapeHtml(name)}, present` : "Present"} ${vouchers.length === 1 ? "this pass" : "these passes"}, on paper or in this email, and mention Accqui before you pay.
      </p>
      ${passes}
      <p style="margin:0 0 22px;">
        <a href="${escapeHtml(portal)}" style="display:inline-block;background:${PLAY_BLUE};color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 22px;border-radius:10px;">
          See it in Rent Rewards
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Your ${vouchers.length === 1 ? "voucher is" : "vouchers are"} also in your Rent Rewards portal. Sign in or join free${email ? ` with <b>${escapeHtml(email)}</b>` : ""} to see ${vouchers.length === 1 ? "it" : "them"}.
      </p>
      ${retention ? `<p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:${PLAY_MUTED};">${escapeHtml(retention)} <a href="https://accqui.com/privacy" style="color:${PLAY_BLUE};">Privacy notice</a>.</p>` : ""}
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Questions about a voucher? Email <a href="mailto:${escapeHtml(support)}" style="color:${PLAY_BLUE};">${escapeHtml(support)}</a>.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">The Accqui team</p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const storyThanks: EmailTemplate = {
  key: "story-thanks",
  name: "Story thanks",
  description:
    "Plain thanks to a storyteller who chose to leave an email with their story. Deliberately date-free.",
  when:
    "Triggered after a /story submission that included an email address. Never sent for anonymous submissions.",
  criticality: "best-effort",
  variables: [],
  render: () => {
    const subject = "Thank you for your story";
    const text = [
      "Hi,",
      "",
      "Thank you for telling us your story, and for trusting us with it.",
      "",
      "A person reads every story we receive, yours included.",
      "",
      "As we learn what renting across the UK is really like, you'll be among the first to hear what we find.",
      "",
      "Change your mind? Reply to this email and we'll remove your address.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · your story", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        Thank you.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Hi,
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Thank you for telling us your story, and for trusting us with it.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        A person reads every story we receive, yours included.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        As we learn what renting across the UK is really like, you&rsquo;ll be among the first to hear what we find.
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Change your mind? Reply to this email and we&rsquo;ll remove your address.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const applicationNotSelected: EmailTemplate = {
  key: "application-not-selected",
  name: "Application: not selected",
  description:
    "Warm, dignified decision email when an admin marks an application rejected. Generic by default; admins can tailor it via the email-templates editor.",
  when:
    "Triggered by updateApplicantStatus when an admin sets status to 'rejected' (the human-decision path; auto-advance does not send this).",
  criticality: "best-effort",
  variables: [
    {
      name: "fullName",
      description: "Applicant's full name (we use only the first word).",
      sample: "Nisarg Shah",
    },
  ],
  render: (vars) => {
    const fullName = String(vars.fullName ?? "");
    const firstName = fullName.trim().split(/\s+/)[0] || "there";
    const subject = "An update on your Accqui application";
    const text = [
      `Hi ${firstName},`,
      "",
      "Thank you for applying to Accqui, and for the time and story you put into your application. A person read it properly.",
      "",
      "After careful review, we won't be moving forward on this occasion. We know that's not the news you wanted.",
      "",
      "We'd like to keep your details in case a future role is a better fit. If you'd rather we didn't, just reply to this email and we'll remove you.",
      "",
      "Thank you for wanting to help build something better for tenants. We wish you well.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · your application", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        An update on your application.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">Hi ${escapeHtml(firstName)},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Thank you for applying to Accqui, and for the time and story you put into your application. A person read it properly.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        After careful review, we won&rsquo;t be moving forward on this occasion. We know that&rsquo;s not the news you wanted.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        We&rsquo;d like to keep your details in case a future role is a better fit. If you&rsquo;d rather we didn&rsquo;t, just reply to this email and we&rsquo;ll remove you.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Thank you for wanting to help build something better for tenants. We wish you well.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const applicationWaitlisted: EmailTemplate = {
  key: "application-waitlisted",
  name: "Application: waitlisted",
  description:
    "Honest holding email when an admin waitlists an application. A real yes, just not now, never a soft rejection. Includes the opt-out line.",
  when:
    "Triggered by updateApplicantStatus when an admin sets status to 'waitlisted' (the human-decision path; auto-advance does not send this).",
  criticality: "best-effort",
  variables: [
    {
      name: "fullName",
      description: "Applicant's full name (we use only the first word).",
      sample: "Nisarg Shah",
    },
  ],
  render: (vars) => {
    const fullName = String(vars.fullName ?? "");
    const firstName = fullName.trim().split(/\s+/)[0] || "there";
    const subject = "An update on your Accqui application";
    const text = [
      `Hi ${firstName},`,
      "",
      "Thank you for applying to Accqui, and for the time and story you put into your application.",
      "",
      "We've placed you on our waitlist. We know \"waitlisted\" often means a polite no. Here it's a real yes, just not right now. We don't have the right place for you at this moment, and we'd rather hold your application honestly than close it.",
      "",
      "If that changes, we'll write to you. We won't promise a date, because we don't know one.",
      "",
      "If you'd rather not wait, just reply to this email and we'll remove you.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · your application", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        A yes, just not now.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">Hi ${escapeHtml(firstName)},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Thank you for applying to Accqui, and for the time and story you put into your application.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        We&rsquo;ve placed you on our waitlist. We know &ldquo;waitlisted&rdquo; often means a polite no. Here it&rsquo;s a real yes, just not right now. We don&rsquo;t have the right place for you at this moment, and we&rsquo;d rather hold your application honestly than close it.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        If that changes, we&rsquo;ll write to you. We won&rsquo;t promise a date, because we don&rsquo;t know one.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        If you&rsquo;d rather not wait, just reply to this email and we&rsquo;ll remove you.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const betaInvite: EmailTemplate = {
  key: "beta-invite",
  name: "Beta invite",
  description:
    "Invites someone to the first London cohort, with a one-time link to accept their place. Copy is deliberately waitlist-agnostic, so admins can also invite an email that never joined the waitlist.",
  when:
    "Triggered from /admin/beta-cohort when an admin sends (or resends) a beta invite.",
  criticality: "best-effort",
  variables: [
    {
      name: "inviteUrl",
      description:
        "Absolute URL the invitee uses to accept their place, e.g. /record/accept/<one-time-token>.",
      sample: "https://accqui.com/record/accept/k4f3p9-very-long-random-token",
    },
  ],
  render: (vars) => {
    // Fall back to the real accept path shape, never an empty href. An
    // empty href would render a button that links to the email itself.
    const inviteUrl = String(vars.inviteUrl ?? "https://accqui.com/record/accept");
    const subject = "Your invitation to the Accqui London beta";
    const text = [
      "Hi,",
      "",
      "We're opening Accqui to a small first group in London, and we'd like you to be part of it.",
      "",
      "The first tool is a move-in record for your tenancy: rooms, notes, and photos, timestamped the moment they reach us. It's yours to export or delete at any time.",
      "",
      "Accept your invitation here:",
      inviteUrl,
      "",
      "The invitation expires in 14 days. If now isn't the right time, you can ignore this email. No harm done.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · London beta", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        London is opening, and you&rsquo;re invited.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Hi,
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        We&rsquo;re opening Accqui to a small first group in London, and we&rsquo;d like you to be part of it.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        The first tool is a move-in record for your tenancy: rooms, notes, and photos, timestamped the moment they reach us. It&rsquo;s yours to export or delete at any time.
      </p>
      <p style="margin:0 0 28px;">
        <a href="${inviteUrl}" style="display:inline-block;background:${PLAY_INK};color:${PLAY_PAPER};text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:999px;">
          Accept your invitation &rarr;
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Or paste this link into your browser:<br>
        <a href="${inviteUrl}" style="color:${PLAY_BLUE};word-break:break-all;text-decoration:underline;">${inviteUrl}</a>
      </p>
      <p style="margin:0 0 28px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        The invitation expires in 14 days. If now isn&rsquo;t the right time, you can ignore this email. No harm done.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const recordCreated: EmailTemplate = {
  key: "record-created",
  name: "Move-in record created",
  description:
    "Confirms a tenant's move-in record exists and hands them its URL. Single transactional send, deliberately no opt-out line, because it implies no ongoing contact.",
  when:
    "Triggered once when a tenant creates their move-in record at /record.",
  criticality: "best-effort",
  variables: [
    {
      name: "recordUrl",
      description: "Absolute URL of the tenant's move-in record.",
      sample: "https://accqui.com/record",
    },
  ],
  render: (vars) => {
    const recordUrl = String(vars.recordUrl ?? "https://accqui.com/record");
    const subject = "Your move-in record is live";
    const text = [
      "Hi,",
      "",
      "Your move-in record is live. It lives here:",
      "",
      recordUrl,
      "",
      "Come back to it any time to add rooms, photos, and notes as you go.",
      "",
      "Every photo you add is timestamped the moment it reaches us. That's the time it arrives with us, not the time it was taken.",
      "",
      "You can export your record or delete it entirely, whenever you choose. It's yours.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · move-in record", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        Your move-in record is live.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Hi,
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Your move-in record is live. Come back to it any time to add rooms, photos, and notes as you go.
      </p>
      <p style="margin:0 0 28px;">
        <a href="${recordUrl}" style="display:inline-block;background:${PLAY_INK};color:${PLAY_PAPER};text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:999px;">
          Open your record &rarr;
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Or paste this link into your browser:<br>
        <a href="${recordUrl}" style="color:${PLAY_BLUE};word-break:break-all;text-decoration:underline;">${recordUrl}</a>
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Every photo you add is timestamped the moment it reaches us. That&rsquo;s the time it arrives with us, not the time it was taken.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        You can export your record or delete it entirely, whenever you choose. It&rsquo;s yours.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const feedbackRequest: EmailTemplate = {
  key: "feedback-request",
  name: "Beta feedback request",
  description:
    "Warm, manually sent note asking a beta cohort member three questions about the move-in record. Replies come straight back to the monitored mailbox.",
  when:
    "Sent manually by an admin when a cohort member has had time with the product. Never automated.",
  criticality: "best-effort",
  variables: [
    {
      name: "firstName",
      description: "Recipient's first name. Optional; greeting falls back to plain 'Hi,'.",
      sample: "Nisarg",
    },
  ],
  render: (vars) => {
    const firstName = String(vars.firstName ?? "").trim();
    const greeting = firstName ? `Hi ${firstName},` : "Hi,";
    const subject = "Three quick questions from Accqui";
    const text = [
      greeting,
      "",
      "You're one of the first people to use Accqui, and what you make of it shapes what we build next. Three questions. Answer as briefly or as fully as you like:",
      "",
      "1. What was confusing?",
      "2. What was missing?",
      "3. Would you trust it, and if not, what would change that?",
      "",
      "Just reply to this email. A person reads every reply.",
      "",
      "Thank you for being early. It matters.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · London beta", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        Three quick questions.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        ${escapeHtml(greeting)}
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        You&rsquo;re one of the first people to use Accqui, and what you make of it shapes what we build next. Three questions. Answer as briefly or as fully as you like:
      </p>
      <ol style="margin:0 0 18px;padding-left:22px;">
        <li style="margin:0 0 8px;font-size:16px;line-height:1.6;color:${PLAY_INK};">What was confusing?</li>
        <li style="margin:0 0 8px;font-size:16px;line-height:1.6;color:${PLAY_INK};">What was missing?</li>
        <li style="margin:0;font-size:16px;line-height:1.6;color:${PLAY_INK};">Would you trust it, and if not, what would change that?</li>
      </ol>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Just reply to this email. A person reads every reply.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Thank you for being early. It matters.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        The Accqui team
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const heardEdition: EmailTemplate = {
  key: "heard-edition",
  name: "What we heard: new edition",
  description:
    "Manually sent, only for a published edition, only to storytellers who asked to hear what we learn. Points to the public /heard edition; no insights are duplicated in the email.",
  when:
    "Sent by hand from /admin/heard when the founder chooses to share a published edition. Never automatic on publish.",
  criticality: "best-effort",
  variables: [
    {
      name: "number",
      description: "The edition's number.",
      sample: 1,
    },
    {
      name: "title",
      description: "The edition's title.",
      sample: "What renters told us this winter",
    },
    {
      name: "url",
      description: "Absolute URL to the published edition on /heard.",
      sample: "https://accqui.com/heard",
    },
  ],
  render: (vars) => {
    const number = String(vars.number ?? "");
    const title = String(vars.title ?? "");
    const url = String(vars.url ?? "https://accqui.com/heard");
    const subject = `What we heard, edition ${number}`;
    const text = [
      "Hi,",
      "",
      "You asked to hear what we learn from the stories renters share. We've just published a new edition of What we heard.",
      "",
      `Edition ${number}: ${title}`,
      "",
      "Read it here:",
      url,
      "",
      "Thank you for telling us your story. It's part of what this is drawn from.",
      "",
      "Reply and we'll stop sending these.",
      "",
      "The Accqui team",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · what we heard", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        What we heard.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Hi,
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        You asked to hear what we learn from the stories renters share. We&rsquo;ve just published a new edition of What we heard.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        <strong>Edition ${escapeHtml(number)}: ${escapeHtml(title)}</strong>
      </p>
      <p style="margin:0 0 28px;">
        <a href="${url}" style="display:inline-block;background:${PLAY_INK};color:${PLAY_PAPER};text-decoration:none;font-size:15px;font-weight:700;padding:14px 28px;border-radius:999px;">
          Read this edition &rarr;
        </a>
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Or paste this link into your browser:<br>
        <a href="${url}" style="color:${PLAY_BLUE};word-break:break-all;text-decoration:underline;">${url}</a>
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">
        Thank you for telling us your story. It&rsquo;s part of what this is drawn from.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${PLAY_MUTED};">
        Reply and we&rsquo;ll stop sending these.
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

// Forward-milestone copy, keyed by the new status. Rejected/waitlisted keep
// their own dedicated templates; these cover the "good news" path.
const APPLICATION_STATUS_COPY: Record<
  string,
  { subject: string; headline: string; body: string[] }
> = {
  shortlisted: {
    subject: "Good news about your Accqui application",
    headline: "You've been shortlisted.",
    body: [
      "Your application stood out. A person read it properly and wanted to take it further, so you've been shortlisted.",
      "We'll be in touch soon with what happens next. There's nothing you need to do right now.",
    ],
  },
  interview_invited: {
    subject: "We'd like to interview you",
    headline: "We'd like to talk.",
    body: [
      "We've really liked what we've seen, and we'd like to invite you to interview.",
      "We'll follow up shortly with a link to book a time that suits you. Keep an eye on your inbox.",
    ],
  },
  offer: {
    subject: "An offer from Accqui",
    headline: "There's an offer for you.",
    body: [
      "We'd like to offer you a place helping build Accqui. We were really impressed by your application.",
      "We'll be in touch with the details. We really hope you'll say yes.",
    ],
  },
  accepted: {
    subject: "Welcome to Accqui",
    headline: "You're in. Welcome aboard.",
    body: [
      "It's official: welcome to Accqui. We're really glad you're joining us.",
      "We'll be in touch shortly with what happens next.",
    ],
  },
};

const applicationStatusUpdate: EmailTemplate = {
  key: "application-status-update",
  name: "Application: status update",
  description:
    "Warm milestone email when an admin moves an application forward (shortlisted, interview invited, offer, accepted). The copy is chosen by the `status` variable. Rejected/waitlisted use their own templates.",
  when:
    "Triggered by updateApplicantStatus when an admin sets a forward status (the human-decision path; auto-advance does not send this).",
  criticality: "best-effort",
  variables: [
    { name: "fullName", description: "Applicant's full name (first word used).", sample: "Nisarg Shah" },
    { name: "status", description: "The new status driving the copy.", sample: "interview_invited" },
  ],
  render: (vars) => {
    const fullName = String(vars.fullName ?? "");
    const firstName = fullName.trim().split(/\s+/)[0] || "there";
    const status = String(vars.status ?? "");
    const copy = APPLICATION_STATUS_COPY[status] ?? APPLICATION_STATUS_COPY.shortlisted;
    const subject = copy.subject;
    const text = [`Hi ${firstName},`, "", ...copy.body, "", "The Accqui team"].join("\n");
    const bodyHtml = copy.body
      .map(
        (p) =>
          `<p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">${escapeHtml(p)}</p>`,
      )
      .join("\n      ");
    const html = `
  <div style="margin:0;padding:0;background:${PLAY_PAPER};">
    <div style="max-width:520px;margin:0 auto;padding:48px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${PLAY_INK};">
      ${emailHeader("Accqui · your application", PLAY_BLUE)}
      <h1 style="margin:0 0 24px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">
        ${escapeHtml(copy.headline)}
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${PLAY_INK};">Hi ${escapeHtml(firstName)},</p>
      ${bodyHtml}
      <p style="margin:28px 0 0;font-size:13px;line-height:1.6;color:${PLAY_MUTED};">The Accqui team</p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

const restartLondonInvite: EmailTemplate = {
  key: "restart-london-invite",
  name: "Restart London: invitation to apply",
  description:
    "Warm invitation to a Restart London applicant to apply for an internship at Accqui, our sister company. Sent manually by an admin to imported Restart London recipients. Includes a one-click unsubscribe footer and List-Unsubscribe headers.",
  when:
    "Sent manually by an admin from /admin/restart-london to imported, eligible Restart London recipients. Never automated.",
  criticality: "best-effort",
  fromName: "The Accqui team",
  fromEmail: "hello@mail.accqui.com",
  variables: [
    {
      name: "firstName",
      description: "Recipient's first name.",
      sample: "Nisarg",
    },
    {
      name: "unsubscribeUrl",
      description:
        "Absolute URL to the recipient's one-click unsubscribe page, includes their unsubscribe token.",
      sample: "https://accqui.com/unsubscribe?token=sample-unsubscribe-token",
    },
  ],
  render: (vars) => {
    const firstName = String(vars.firstName ?? "").trim() || "there";
    const unsubscribeUrl = String(vars.unsubscribeUrl ?? "");
    const subject =
      "After your Restart London application, one more invitation";
    const footerLine =
      "You're receiving this because you applied to Restart London, Accqui's sister company. If you'd prefer not to hear from us, unsubscribe here:";
    const text = [
      `Hi ${firstName},`,
      "",
      "A little while ago you applied to Restart London. That process has now wrapped up, but before you move on, there's something we'd really like you to see.",
      "",
      "Think about the last place you rented.",
      "",
      "You got about fifteen minutes inside, and then you were expected to commit to a year of your life. You had no idea what the last tenant went through. No idea how the landlord behaves once the deposit clears. No idea which small thing you spotted at the viewing would become the problem that wrecks the whole tenancy. Nobody does. That information just doesn't exist anywhere you can reach it.",
      "",
      "That's the part of renting nobody can see today: the real history of a property, the truth about a landlord, the experience of the people who lived there before you. We're building it. We call it the truth layer for renting.",
      "",
      "Our vision is simple. No one should ever have to sign in the dark again.",
      "",
      "Restart London is our sister company, and Accqui is where this gets built. It's early and the team is small, so whoever joins now shapes all of it. Whether you're into engineering, design, marketing, ops or research, there's real work here with your name on it.",
      "",
      "You already put yourself forward once, which tells us you might be exactly who we're looking for. If any of this lands with you, come build it with us:",
      "https://accqui.com/join",
      "",
      "If you've already applied, thank you. We're reading through them now.",
      "",
      "Any questions, just reply to this email. We're happy to help.",
      "",
      "The Accqui team",
      "",
      footerLine,
      unsubscribeUrl,
    ].join("\n");
    // Branded, Outlook-safe table layout: Accqui logo, blue CTA button, on the
    // brand paper background. (Richer than a plain note, so slightly more likely
    // to land in Gmail's Promotions tab — that trade-off is intentional here.)
    const html = `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PLAY_PAPER};margin:0;padding:0;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:14px;">
          <tr><td align="center" style="padding:36px 40px 10px;">
            <img src="${BRAND_LOCKUP_URL}" alt="Accqui" width="168" style="display:block;width:168px;max-width:168px;height:auto;border:0;outline:none;text-decoration:none;">
          </td></tr>
          <tr><td style="padding:6px 40px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
            <p style="margin:0 0 10px;font-size:11px;font-weight:800;letter-spacing:0.18em;text-transform:uppercase;color:${PLAY_BLUE};">An invitation from the Accqui team</p>
            <h1 style="margin:0 0 18px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${PLAY_INK};">You shouldn&rsquo;t have to rent blind.</h1>
          </td></tr>
          <tr><td style="padding:0 40px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.62;color:${PLAY_INK};">
            <p style="margin:0 0 16px;">Hi ${escapeHtml(firstName)},</p>
            <p style="margin:0 0 16px;">A little while ago you applied to Restart London. That process has now wrapped up, but before you move on, there&rsquo;s something we&rsquo;d really like you to see.</p>
            <p style="margin:0 0 16px;">Think about the last place you rented. You got about fifteen minutes inside, and then you were expected to commit to a year of your life. You had no idea what the last tenant went through. No idea how the landlord behaves once the deposit clears. No idea which small thing you spotted at the viewing would become the problem that wrecks the whole tenancy. Nobody does. That information just doesn&rsquo;t exist anywhere you can reach it.</p>
            <p style="margin:0 0 16px;">That&rsquo;s the part of renting nobody can see today: the real history of a property, the truth about a landlord, the experience of the people who lived there before you. We&rsquo;re building it. We call it the <strong>truth layer for renting</strong>.</p>
            <p style="margin:0 0 16px;">Our vision is simple. No one should ever have to sign in the dark again.</p>
            <p style="margin:0 0 16px;">Restart London is our sister company, and Accqui is where this gets built. It&rsquo;s early and the team is small, so whoever joins now shapes all of it. Whether you&rsquo;re into engineering, design, marketing, ops or research, there&rsquo;s real work here with your name on it.</p>
            <p style="margin:0 0 24px;">You already put yourself forward once, which tells us you might be exactly who we&rsquo;re looking for. If any of this lands with you, come build it with us.</p>
          </td></tr>
          <tr><td align="center" style="padding:0 40px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
              <td align="center" bgcolor="${PLAY_BLUE}" style="border-radius:999px;">
                <a href="https://accqui.com/join" style="display:inline-block;padding:14px 34px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">Apply to Accqui &rarr;</a>
              </td>
            </tr></table>
          </td></tr>
          <tr><td align="center" style="padding:10px 40px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;color:${PLAY_MUTED};">
            or go to <a href="https://accqui.com/join" style="color:${PLAY_BLUE};text-decoration:underline;">accqui.com/join</a>
          </td></tr>
          <tr><td style="padding:22px 40px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.62;color:${PLAY_INK};">
            <p style="margin:0 0 16px;">If you&rsquo;ve already applied, thank you. We&rsquo;re reading through them now.</p>
            <p style="margin:0 0 16px;">Any questions, just reply to this email. We&rsquo;re happy to help.</p>
            <p style="margin:0;font-weight:600;">The Accqui team</p>
          </td></tr>
          <tr><td style="padding:26px 40px 36px;">
            <hr style="border:none;height:1px;background:rgba(17,17,17,0.10);margin:0 0 16px;">
            <p style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.6;color:${PLAY_MUTED};">${escapeHtml(footerLine)} <a href="${unsubscribeUrl}" style="color:${PLAY_MUTED};text-decoration:underline;">Unsubscribe</a></p>
          </td></tr>
        </table>
      </td>
    </tr>
  </table>`;
    return { subject, text, html };
  },
};

// ─── Registry ─────────────────────────────────────────────────────────────

export const EMAIL_TEMPLATES: Record<EmailTemplateKey, EmailTemplate> = {
  "application-received": applicationReceived,
  "interview-invite": interviewInvite,
  "interview-confirmed": interviewConfirmed,
  "interview-cancelled": interviewCancelled,
  "magic-link": magicLink,
  "password-reset": passwordReset,
  "verify-email": verifyEmail,
  "candidate-feedback": candidateFeedback,
  "otp-code": otpCode,
  "admin-invite": adminInvite,
  "welcome-temp-password": welcomeTempPassword,
  "waitlist-welcome": waitlistWelcome,
  "renting-review-thanks": rentingReviewThanks,
  "story-thanks": storyThanks,
  "events-tickets": eventsTickets,
  "offer-vouchers": offerVouchers,
  "application-not-selected": applicationNotSelected,
  "application-waitlisted": applicationWaitlisted,
  "beta-invite": betaInvite,
  "record-created": recordCreated,
  "feedback-request": feedbackRequest,
  "heard-edition": heardEdition,
  "application-follow-up": applicationFollowUp,
  "application-status-update": applicationStatusUpdate,
  "restart-london-invite": restartLondonInvite,
};

export function getTemplate(key: EmailTemplateKey): EmailTemplate {
  const t = EMAIL_TEMPLATES[key];
  if (!t) throw new Error(`Unknown email template: ${key}`);
  return t;
}

/** Build a Record<string, unknown> from a template's variables for previewing. */
export function buildSampleVars(template: EmailTemplate): Record<string, unknown> {
  const vars: Record<string, unknown> = {};
  for (const v of template.variables) {
    vars[v.name] = v.sample;
  }
  return vars;
}
