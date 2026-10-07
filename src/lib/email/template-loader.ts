// Render an email with optional DB-backed admin overrides.
//
// Looks up email_template_overrides for the given template_key. For each
// field (subject, text_body, html_body) it prefers a non-null override over
// the code default. Override strings can use {{variableName}} placeholders
// that we substitute with the same vars the code template would receive.
//
// Uses supabaseAdmin (service-role) because most emails are sent from
// contexts where the current user isn't admin (an applicant submitting,
// a recovery flow, etc.) so we need to bypass RLS to read the overrides
// table.
//
// Safe by construction: only the documented variables are substituted.
// Unknown placeholders are left as-is (good signal during preview).

import { messagingRepository } from "@/lib/messaging";
import { legalLine } from "@/lib/legal";
import {
  EMAIL_TEMPLATES,
  escapeHtml,
  type EmailTemplateKey,
  type RenderedEmail,
  getTemplate,
} from "./templates";

// UK trading disclosures (Companies Act 2006 s.82) require the registered
// identity on business email. Appended here — the single choke point every
// send passes through — so it applies to code defaults AND admin overrides
// without each template carrying its own copy.
function withLegalFooter(rendered: RenderedEmail): RenderedEmail {
  const line = legalLine();
  const text = `${rendered.text}\n\n···\n${line}`;
  const footerHtml = `
      <p style="margin:32px 0 0;padding-top:16px;border-top:1px solid rgba(17,17,17,0.12);font-size:12px;line-height:1.6;color:#6B675F;text-align:center;">
        ${line}
      </p>`;
  // Inject inside the outer wrapper divs so the footer sits on the email's
  // paper background; fall back to a plain append if a template ever
  // changes its closing structure.
  const m = rendered.html.match(/(\s*<\/div>\s*<\/div>)\s*$/);
  const html = m
    ? rendered.html.slice(0, m.index) + footerHtml + m[1]
    : rendered.html + footerHtml;
  return { subject: rendered.subject, text, html };
}

/**
 * Replace {{name}} placeholders with values from `vars`.
 *
 * `html: true` escapes every substituted VALUE for an HTML context. The code
 * templates escape their own vars, but DB-override html_body interpolation
 * previously injected raw values — an applicant-controlled fullName like
 * `<img onerror=…>` would land unescaped in an admin-edited template. The
 * override TEMPLATE itself stays raw (admins legitimately write HTML); only
 * the substituted values are escaped.
 */
export function interpolate(
  template: string,
  vars: Record<string, unknown>,
  opts: { html?: boolean } = {},
): string {
  const enc = (s: string) => (opts.html ? escapeHtml(s) : s);
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) {
      const v = vars[name];
      if (Array.isArray(v)) {
        // For array vars used in plain text (e.g. bullets), render as a simple
        // bullet list. Authors editing the text version of candidate-feedback
        // can use {{strengths}} to get a bulleted list.
        return v.map((item) => `• ${enc(String(item))}`).join(opts.html ? "<br>" : "\n");
      }
      return enc(String(v ?? ""));
    }
    return match; // unknown placeholder — keep as-is
  });
}

/** Fetch a single override row, or null if none. */
export async function getOverride(
  key: EmailTemplateKey,
): Promise<{
  subject: string | null;
  text_body: string | null;
  html_body: string | null;
  disabled: boolean;
  updated_at: string;
  updated_by: string | null;
} | null> {
  try {
    return await messagingRepository().getTemplateOverride(key);
  } catch (error) {
    // Don't block sends on a transient read error — fall back to defaults.
    console.error(
      `[email-loader] failed to read override for ${key}: ${error instanceof Error ? error.message : "unknown"}`,
    );
    return null;
  }
}

/**
 * Render an email, applying any DB override on top of the code default.
 * Per field: a non-null override (subject/text_body/html_body) wins over
 * the code default. Override strings get {{variable}} interpolation.
 *
 * Returns null when the template has been DISABLED via the admin UI —
 * resend.ts treats null as "skip this send". This lets ops pause an
 * email flow without redeploying.
 */
export async function renderWithOverrides(
  key: EmailTemplateKey,
  vars: Record<string, unknown>,
): Promise<RenderedEmail | null> {
  const template = getTemplate(key);

  const override = await getOverride(key);
  if (override?.disabled) {
    console.warn(
      `[email-loader] template ${key} is disabled via admin UI — skipping send.`,
    );
    return null;
  }

  const defaultRendered = template.render(vars);
  if (!override) return withLegalFooter(defaultRendered);

  return withLegalFooter({
    subject:
      override.subject != null
        ? interpolate(override.subject, vars)
        : defaultRendered.subject,
    text:
      override.text_body != null
        ? interpolate(override.text_body, vars)
        : defaultRendered.text,
    html:
      override.html_body != null
        ? interpolate(override.html_body, vars, { html: true })
        : defaultRendered.html,
  });
}

/** Rewards' strict caller supplies its successful lookup; no hidden DB fallback. */
export function renderWithVerifiedOverride(
  key: EmailTemplateKey,
  vars: Record<string, unknown>,
  override: Awaited<ReturnType<typeof getOverride>>,
): RenderedEmail | null {
  if (override?.disabled) return null;
  const defaults = getTemplate(key).render(vars);
  if (!override) return withLegalFooter(defaults);
  return withLegalFooter({
    subject: override.subject != null ? interpolate(override.subject, vars) : defaults.subject,
    text: override.text_body != null ? interpolate(override.text_body, vars) : defaults.text,
    html: override.html_body != null ? interpolate(override.html_body, vars, { html: true }) : defaults.html,
  });
}

/** All template keys — for the admin index page. */
export function allTemplateKeys(): EmailTemplateKey[] {
  return Object.keys(EMAIL_TEMPLATES) as EmailTemplateKey[];
}
