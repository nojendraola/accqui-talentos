// Email template registry — the source of truth for every email Accqui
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

/** Standard email header with the wide horizontal Accqui lockup. */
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

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ─── Template type ────────────────────────────────────────────────────────

export type EmailTemplateKey =
  | "application-received"
  | "interview-invite"
  | "magic-link"
  | "password-reset"
  | "candidate-feedback"
  | "otp-code"
  | "admin-invite"
  | "welcome-temp-password";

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
    const subject = "We've got your application — thank you";
    const text = [
      `Hi ${firstName},`,
      "",
      "Thank you for applying to join us at Accqui. Your application has landed safely, and we're glad you're here.",
      "",
      "Here's what happens next: a person on the team reads your application properly — we use AI tools to help us organise and summarise, but people make every decision. It takes us a little time to do that justice, so please bear with us. If your story resonates, we'll be in touch to talk.",
      "",
      "You can return to your application any time, and there's nothing more you need to do for now.",
      "",
      "Thank you for wanting to help us fix renting in Britain. It matters.",
      "",
      "— Team Accqui",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
      ${emailHeader("Accqui · TalentOS", RUST)}
      <h1 style="margin:0 0 24px;font-size:30px;line-height:1.1;font-weight:700;color:${INK};">
        We've got your application.
      </h1>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">Hi ${escapeHtml(firstName)},</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        Thank you for applying to join us at Accqui. Your application has landed safely, and we're glad you're here.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        Here's what happens next: a person on the team reads your application properly &mdash; we use AI tools to help us organise and summarise, but people make every decision. It takes us a little time to do that justice, so please bear with us. If your story resonates, we'll be in touch to talk.
      </p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.6;">
        You can return to your application any time, and there's nothing more you need to do for now.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;">
        Thank you for wanting to help us fix renting in Britain. It matters.
      </p>
      <p style="margin:0;font-size:16px;line-height:1.6;color:${RUST};font-weight:600;">
        &mdash; Team Accqui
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
      "— Team Accqui",
    ].join("\n");
    const html = `
  <div style="margin:0;padding:0;background:${PAPER};">
    <div style="max-width:560px;margin:0 auto;padding:40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
      ${emailHeader("Accqui · TalentOS", RUST)}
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
        It's an honest conversation, not an interrogation &mdash; we want to understand how you think and what you'd want to build with us. Come as you are.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;">
        If none of the times work, just reply to this email and we'll find something that does.
      </p>
      <p style="margin:0;font-size:16px;line-height:1.6;color:${RUST};font-weight:600;">
        &mdash; Team Accqui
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
    "One-time sign-in link. Click → land at /portal authenticated. Backwards-compatible — magic-link UI was removed but this template still ships for fallback/internal use.",
  when: "Triggered by /auth/signin magic-link request (if re-enabled).",
  criticality: "critical",
  variables: [
    {
      name: "linkUrl",
      description: "Supabase admin/generate_link action_link (one-time use).",
      sample:
        "https://kslhjgbvivxtgbeikpsr.supabase.co/auth/v1/verify?token=…&type=magiclink&redirect_to=https://accqui.com/auth/callback?next=/portal",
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
      "The link is good for a single use — if it expires, just request another from /portal.",
      "If you didn't ask for this, you can safely ignore this email.",
      "",
      "— Team Accqui",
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
        "https://kslhjgbvivxtgbeikpsr.supabase.co/auth/v1/verify?token=…&type=recovery&redirect_to=https://accqui.com/auth/reset",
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
      "The link is good for a single use and expires in an hour. If you didn't ask for this, you can safely ignore this email — your password won't be changed.",
      "",
      "— Team Accqui",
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
    return { subject, text, html };
  },
};

const candidateFeedback: EmailTemplate = {
  key: "candidate-feedback",
  name: "Candidate interview feedback",
  description:
    "Admin-approved, super-admin-sent feedback to a candidate who was not selected after interview. Highly sensitive — only sent after safety check passes.",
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
      description: "Array of bullet points — what stood out.",
      sample: [
        "Clear, structured thinking under pressure.",
        "Strong communication — your written answers were precise.",
      ],
    },
    {
      name: "improvementAreas",
      description: "Array of bullet points — areas to keep building.",
      sample: [
        "More hands-on experience shipping production systems would strengthen the next conversation.",
      ],
    },
    {
      name: "suggestedNextSteps",
      description: "Array of bullet points — concrete next steps.",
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
      "Team Accqui",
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
      ${emailHeader("Accqui · TalentOS", RUST)}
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
        &mdash; Team Accqui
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
      "If you didn't request this, you can safely ignore this email — nobody can verify the account without it.",
      "",
      "— Team Accqui",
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
        If you didn't request this code, you can safely ignore this email &mdash; nobody can verify the account without it.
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
    const inviterName = String(vars.inviterName ?? "Team Accqui");
    const acceptUrl = String(vars.acceptUrl ?? "");
    const expiresInDays = String(vars.expiresInDays ?? "7");
    const subject = "You're invited to be an admin at Accqui";
    const text = [
      "Hi,",
      "",
      `${inviterName} has invited you to be an admin at Accqui.`,
      "",
      "Admins can review applications, run interviews, and help shape who joins the team. It's a real responsibility — and it's one we're glad to share with you.",
      "",
      "Click here to accept the invite and set up your account:",
      acceptUrl,
      "",
      `The invite expires in ${expiresInDays} days. If you didn't expect this, you can safely ignore it.`,
      "",
      "— Team Accqui",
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
        Admins can review applications, run interviews, and help shape who joins the team. It&rsquo;s a real responsibility &mdash; and one we&rsquo;re glad to share with you.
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
    const subject = "Welcome to Accqui — your temporary password";
    const text = [
      `Hi ${firstName},`,
      "",
      "Thank you for verifying your email. You're now set up to apply to Accqui.",
      "",
      "Your application is being saved as you go. If you leave and come back later, just sign in and we'll pick up exactly where you left off — nothing lost.",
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
      "— Team Accqui",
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
        Your application is being saved as you go. If you leave and come back later, just sign in and we&rsquo;ll pick up <strong>exactly where you left off</strong> &mdash; nothing lost.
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
        <span style="color:${PLAY_MUTED};">— Team Accqui</span>
      </p>
    </div>
  </div>`;
    return { subject, text, html };
  },
};

// ─── Registry ─────────────────────────────────────────────────────────────

export const EMAIL_TEMPLATES: Record<EmailTemplateKey, EmailTemplate> = {
  "application-received": applicationReceived,
  "interview-invite": interviewInvite,
  "magic-link": magicLink,
  "password-reset": passwordReset,
  "candidate-feedback": candidateFeedback,
  "otp-code": otpCode,
  "admin-invite": adminInvite,
  "welcome-temp-password": welcomeTempPassword,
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
