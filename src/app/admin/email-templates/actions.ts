"use server";

// Admin server actions for managing email-template overrides.
// All actions are admin-gated by `requireAdmin()` at the entry — only the
// admin role can save/reset overrides, toggle disabled, or send test emails.
//
// Saves are also audit-logged (entity_type='email_template_override') so we
// can answer "who changed this and when" from /admin/email-templates/<key>/history.

import { revalidatePath } from "next/cache";
import { Resend } from "resend";
import { requireAdmin } from "@/lib/admin/guards";
import { messagingRepository } from "@/lib/messaging";
import { marketingSurface } from "@/lib/messaging/marketing-contract";
import { logAudit } from "@/lib/audit";
import {
  EMAIL_TEMPLATES,
  type EmailTemplateKey,
  buildSampleVars,
  getTemplate,
} from "@/lib/email/templates";
import {
  interpolate,
  renderWithOverrides,
  getOverride,
} from "@/lib/email/template-loader";

const VALID_KEYS = Object.keys(EMAIL_TEMPLATES) as EmailTemplateKey[];

function validateKey(raw: string): EmailTemplateKey | null {
  return (VALID_KEYS as readonly string[]).includes(raw)
    ? (raw as EmailTemplateKey)
    : null;
}

/**
 * Minimal HTML sanitizer — strip the most dangerous patterns without removing
 * legitimate email markup (inline styles, tables, links, images).
 *
 * We don't introduce DOMPurify here because the BUILD_CONTRACT forbids new
 * deps. The admin saving these is authenticated + trusted, so this is
 * defence-in-depth rather than the primary safety control.
 *
 * Patterns removed:
 *   - <script>…</script> blocks (case-insensitive, with optional attributes)
 *   - <script /> self-closing
 *   - <iframe>…</iframe> blocks
 *   - on*="…" event handler attributes
 *   - href="javascript:…" / src="javascript:…"
 */
function sanitizeHtml(input: string): string {
  let s = input;
  // Strip <script>…</script>
  s = s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  // Strip self-closing or empty <script />
  s = s.replace(/<script\b[^>]*\/?>/gi, "");
  // Strip <iframe>…</iframe>
  s = s.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "");
  s = s.replace(/<iframe\b[^>]*\/?>/gi, "");
  // Strip on*="..." event handler attributes (onclick, onerror, etc.)
  s = s.replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "");
  s = s.replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "");
  // Strip javascript: URLs in href and src
  s = s.replace(/\b(href|src)\s*=\s*"javascript:[^"]*"/gi, "$1=\"#\"");
  s = s.replace(/\b(href|src)\s*=\s*'javascript:[^']*'/gi, "$1='#'");
  return s;
}

export interface SaveResult {
  ok: boolean;
  message: string;
}

/** Save override fields for a template. Empty string clears that field (= use default). */
export async function saveTemplateOverrideAction(
  rawKey: string,
  fields: {
    subject?: string;
    textBody?: string;
    htmlBody?: string;
  },
): Promise<SaveResult> {
  if (rawKey === "events-tickets") return { ok: false, message: "Unknown template." };
  const ctx = await requireAdmin();
  const key = validateKey(rawKey);
  if (!key) return { ok: false, message: "Unknown template." };

  // Empty string from the form = clear (= use code default). Convert to null.
  const cleanField = (v: string | undefined) =>
    v && v.trim().length > 0 ? v : null;

  const subject = cleanField(fields.subject);
  const text_body = cleanField(fields.textBody);
  // HTML body is sanitized before storage (defence-in-depth — admin is trusted).
  const html_body_raw = cleanField(fields.htmlBody);
  const html_body =
    html_body_raw === null ? null : sanitizeHtml(html_body_raw);

  // If all three are null AND disabled flag is false, that's equivalent to no
  // override — delete the row. (Disabled state requires the row to exist.)
  const previousOverride = await getOverride(key);
  if (
    subject === null &&
    text_body === null &&
    html_body === null &&
    !previousOverride?.disabled
  ) {
    return await resetTemplateOverrideAction(rawKey);
  }

  try {
    await messagingRepository().saveTemplateOverride({
      templateKey: key,
      subject,
      textBody: text_body,
      htmlBody: html_body,
      // Preserve the disabled flag on save (admins toggle it separately).
      disabled: previousOverride?.disabled ?? false,
      updatedBy: ctx.userId,
    });
  } catch (error) {
    console.error("[email-template-actions] save failed:", error);
    return { ok: false, message: "Couldn't save. Please try again." };
  }

  // Audit log — what changed.
  await logAudit({
    action: "email_template_save",
    entityType: "email_template_override",
    entityId: key,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    before: previousOverride
      ? {
          subject: previousOverride.subject,
          text_body: previousOverride.text_body,
          html_body: previousOverride.html_body,
          disabled: previousOverride.disabled,
        }
      : null,
    after: {
      subject,
      text_body,
      html_body,
      disabled: previousOverride?.disabled ?? false,
    },
  });

  revalidatePath("/admin/email-templates");
  revalidatePath(`/admin/email-templates/${key}`);
  revalidatePath(`/admin/email-templates/${key}/history`);
  return { ok: true, message: "Saved. Future emails will use these values." };
}

/** Delete the override row — sends will use the code default again. */
export async function resetTemplateOverrideAction(
  rawKey: string,
): Promise<SaveResult> {
  if (rawKey === "events-tickets") return { ok: false, message: "Unknown template." };
  const ctx = await requireAdmin();
  const key = validateKey(rawKey);
  if (!key) return { ok: false, message: "Unknown template." };

  const previousOverride = await getOverride(key);
  try {
    await messagingRepository().deleteTemplateOverride(key);
  } catch (error) {
    console.error("[email-template-actions] reset failed:", error);
    return { ok: false, message: "Couldn't reset. Please try again." };
  }

  await logAudit({
    action: "email_template_reset",
    entityType: "email_template_override",
    entityId: key,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    before: previousOverride
      ? {
          subject: previousOverride.subject,
          text_body: previousOverride.text_body,
          html_body: previousOverride.html_body,
          disabled: previousOverride.disabled,
        }
      : null,
    after: null,
  });

  revalidatePath("/admin/email-templates");
  revalidatePath(`/admin/email-templates/${key}`);
  revalidatePath(`/admin/email-templates/${key}/history`);
  return { ok: true, message: "Reset to code default." };
}

/** Toggle disabled flag (pause/resume sends without redeploy). */
export async function toggleTemplateDisabledAction(
  rawKey: string,
  disable: boolean,
): Promise<SaveResult> {
  if (rawKey === "events-tickets") return { ok: false, message: "Unknown template." };
  const ctx = await requireAdmin();
  const key = validateKey(rawKey);
  if (!key) return { ok: false, message: "Unknown template." };

  const previousOverride = await getOverride(key);
  try {
    await messagingRepository().saveTemplateOverride({
      templateKey: key,
      // Preserve existing override content on disable.
      subject: previousOverride?.subject ?? null,
      textBody: previousOverride?.text_body ?? null,
      htmlBody: previousOverride?.html_body ?? null,
      disabled: disable,
      updatedBy: ctx.userId,
    });
  } catch (error) {
    console.error(
      "[email-template-actions] toggle disabled failed:",
      error,
    );
    return {
      ok: false,
      message: "Couldn't change disabled state. Please try again.",
    };
  }

  await logAudit({
    action: disable ? "email_template_disable" : "email_template_enable",
    entityType: "email_template_override",
    entityId: key,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    before: { disabled: previousOverride?.disabled ?? false },
    after: { disabled: disable },
  });

  revalidatePath("/admin/email-templates");
  revalidatePath(`/admin/email-templates/${key}`);
  revalidatePath(`/admin/email-templates/${key}/history`);
  return {
    ok: true,
    message: disable
      ? "Template paused. Sends will be skipped until re-enabled."
      : "Template re-enabled. Sends will resume.",
  };
}

/**
 * Send a test email rendered with the SAMPLE values declared on the template,
 * applying the current saved override. The test recipient is the admin's own
 * email address by default — pass another address to override.
 */
export async function sendTestEmailAction(
  rawKey: string,
  recipient: string,
): Promise<SaveResult> {
  // Sample/override sends have no member consent or unsubscribe authority.
  // Refuse before touching the legacy admin/provider path on Rewards builds.
  if (marketingSurface(process.env) !== "legacy") {
    return { ok: false, message: "Test emails are unavailable on this product surface." };
  }
  if (rawKey === "events-tickets") return { ok: false, message: "Unknown template." };
  const ctx = await requireAdmin();
  const key = validateKey(rawKey);
  if (!key) return { ok: false, message: "Unknown template." };

  const to = (recipient || "").trim();
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    return { ok: false, message: "Please enter a valid email address." };
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return {
      ok: false,
      message:
        "Email isn't configured in this environment (RESEND_API_KEY missing).",
    };
  }
  const from = process.env.RESEND_FROM_EMAIL || "hello@accqui.com";

  const template = getTemplate(key);
  const sampleVars = buildSampleVars(template);
  // Use renderWithOverrides so test uses the current saved override values.
  const rendered = await renderWithOverrides(key, sampleVars);
  if (!rendered) {
    return {
      ok: false,
      message:
        "This template is currently DISABLED. Re-enable it before sending a test.",
    };
  }

  // Annotate subject so the recipient knows this is a test.
  const annotated = {
    ...rendered,
    subject: `[TEST · sent by ${ctx.email}] ${rendered.subject}`,
  };

  try {
    const resend = new Resend(apiKey);
    const { error } = await resend.emails.send({
      from,
      to,
      subject: annotated.subject,
      text: annotated.text,
      html: annotated.html,
    });
    if (error) {
      return {
        ok: false,
        message: `Resend rejected the send: ${error.message ?? String(error)}`,
      };
    }
  } catch (err) {
    console.error("[email-template-actions] send-test threw:", err);
    return {
      ok: false,
      message: "Couldn't send the test. Check Netlify logs for details.",
    };
  }

  // Audit a test-send so the history shows "Ola sent a test for magic-link".
  await logAudit({
    action: "email_template_test_send",
    entityType: "email_template_override",
    entityId: key,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: { recipient: to },
  });

  return {
    ok: true,
    message: `Test sent to ${to} using sample values.`,
  };
}

/** Server-side preview helper — render with override + sample vars. Useful for the editor's "preview" tab. */
export async function previewWithOverridesAction(
  rawKey: string,
): Promise<
  | { ok: true; subject: string; text: string; html: string; disabled: boolean }
  | { ok: false; message: string }
> {
  if (rawKey === "events-tickets") return { ok: false, message: "Unknown template." };
  await requireAdmin();
  const key = validateKey(rawKey);
  if (!key) return { ok: false, message: "Unknown template." };
  const template = getTemplate(key);
  const sampleVars = buildSampleVars(template);
  const rendered = await renderWithOverrides(key, sampleVars);
  if (!rendered) {
    return {
      ok: true,
      disabled: true,
      subject: "(disabled)",
      text: "(template is disabled)",
      html: "<p>This template is currently disabled and won't be sent.</p>",
    };
  }
  return { ok: true, disabled: false, ...rendered };
}

/** Live preview using an in-progress (UNSAVED) override draft. */
export async function previewWithDraftAction(
  rawKey: string,
  draft: { subject?: string; textBody?: string; htmlBody?: string },
): Promise<
  | { ok: true; subject: string; text: string; html: string }
  | { ok: false; message: string }
> {
  if (rawKey === "events-tickets") return { ok: false, message: "Unknown template." };
  await requireAdmin();
  const key = validateKey(rawKey);
  if (!key) return { ok: false, message: "Unknown template." };
  const template = getTemplate(key);
  const sampleVars = buildSampleVars(template);
  const defaultRendered = template.render(sampleVars);
  return {
    ok: true,
    subject:
      draft.subject && draft.subject.length > 0
        ? interpolate(draft.subject, sampleVars)
        : defaultRendered.subject,
    text:
      draft.textBody && draft.textBody.length > 0
        ? interpolate(draft.textBody, sampleVars)
        : defaultRendered.text,
    html:
      draft.htmlBody && draft.htmlBody.length > 0
        ? interpolate(sanitizeHtml(draft.htmlBody), sampleVars)
        : defaultRendered.html,
  };
}
