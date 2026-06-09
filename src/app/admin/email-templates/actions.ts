"use server";

// Admin server actions for managing email-template overrides.
// All three are admin-gated by `requireAdmin()` at the entry — only the
// admin role can save/reset overrides or send test emails.

import { revalidatePath } from "next/cache";
import { Resend } from "resend";
import { requireAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  EMAIL_TEMPLATES,
  type EmailTemplateKey,
  buildSampleVars,
  getTemplate,
} from "@/lib/email/templates";
import { interpolate, renderWithOverrides } from "@/lib/email/template-loader";

const VALID_KEYS = Object.keys(EMAIL_TEMPLATES) as EmailTemplateKey[];

function validateKey(raw: string): EmailTemplateKey | null {
  return (VALID_KEYS as readonly string[]).includes(raw)
    ? (raw as EmailTemplateKey)
    : null;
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
  const ctx = await requireAdmin();
  const key = validateKey(rawKey);
  if (!key) return { ok: false, message: "Unknown template." };

  // Empty string from the form = clear (= use code default). Convert to null.
  const cleanField = (v: string | undefined) =>
    v && v.trim().length > 0 ? v : null;

  const subject = cleanField(fields.subject);
  const text_body = cleanField(fields.textBody);
  const html_body = cleanField(fields.htmlBody);

  // If all three are null, that's equivalent to no override — delete the row.
  if (subject === null && text_body === null && html_body === null) {
    return await resetTemplateOverrideAction(rawKey);
  }

  const admin = supabaseAdmin();
  const { error } = await admin.from("email_template_overrides").upsert(
    {
      template_key: key,
      subject,
      text_body,
      html_body,
      updated_by: ctx.userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "template_key" },
  );
  if (error) {
    console.error("[email-template-actions] save failed:", error.message);
    return { ok: false, message: "Couldn't save. Please try again." };
  }
  revalidatePath("/admin/email-templates");
  revalidatePath(`/admin/email-templates/${key}`);
  return { ok: true, message: "Saved. Future emails will use these values." };
}

/** Delete the override row — sends will use the code default again. */
export async function resetTemplateOverrideAction(
  rawKey: string,
): Promise<SaveResult> {
  await requireAdmin();
  const key = validateKey(rawKey);
  if (!key) return { ok: false, message: "Unknown template." };

  const admin = supabaseAdmin();
  const { error } = await admin
    .from("email_template_overrides")
    .delete()
    .eq("template_key", key);
  if (error) {
    console.error("[email-template-actions] reset failed:", error.message);
    return { ok: false, message: "Couldn't reset. Please try again." };
  }
  revalidatePath("/admin/email-templates");
  revalidatePath(`/admin/email-templates/${key}`);
  return { ok: true, message: "Reset to code default." };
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

  return {
    ok: true,
    message: `Test sent to ${to} using sample values.`,
  };
}

/** Server-side preview helper — render with override + sample vars. Useful for the editor's "preview" tab. */
export async function previewWithOverridesAction(
  rawKey: string,
): Promise<{
  subject: string;
  text: string;
  html: string;
  ok: true;
} | { ok: false; message: string }> {
  await requireAdmin();
  const key = validateKey(rawKey);
  if (!key) return { ok: false, message: "Unknown template." };
  const template = getTemplate(key);
  const sampleVars = buildSampleVars(template);
  const rendered = await renderWithOverrides(key, sampleVars);
  return { ok: true, ...rendered };
}

/** Live preview using an in-progress (UNSAVED) override draft. */
export async function previewWithDraftAction(
  rawKey: string,
  draft: { subject?: string; textBody?: string; htmlBody?: string },
): Promise<{
  subject: string;
  text: string;
  html: string;
  ok: true;
} | { ok: false; message: string }> {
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
        ? interpolate(draft.htmlBody, sampleVars)
        : defaultRendered.html,
  };
}
