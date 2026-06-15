// Portal access provisioning for applicants.
//
// After an application is submitted we want the applicant to be able to sign
// in and track their progress. This helper guarantees they have working
// credentials and emails them — without ever clobbering a password the
// applicant chose themselves.
//
// Server-only: reads the service-role key (via supabaseAdmin) and must never
// be bundled for the browser. Imported only by "use server" actions.

import { randomBytes } from "crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendWelcomeTempPassword } from "@/lib/email/resend";

/** A 16-char temp password (~96 bits of entropy) from an unambiguous alphabet. */
export function genTempPassword(): string {
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_";
  const bytes = randomBytes(16);
  return Array.from(bytes)
    .map((b) => alphabet[b % alphabet.length])
    .join("");
}

export type EnsureAccessResult = {
  /** True when a fresh temp password was set AND the credentials email sent. */
  issued: boolean;
  reason: "created" | "reset" | "already_has_access" | "failed";
};

/**
 * Ensure the applicant can sign in to their portal, and email them working
 * credentials. Idempotent and safe to call again on resubmit:
 *
 *   - no auth account yet         → create one + email a temp password
 *   - account, never signed in    → reset to a fresh temp password + email it
 *   - account, has signed in      → leave their password untouched (they have
 *                                   their own access; nothing is emailed)
 *
 * Best-effort by contract: callers run this off the critical path and ignore
 * failures (the application is already saved). Returns a result for logging.
 */
export async function ensurePortalAccess(
  email: string,
  fullName: string,
  opts?: { entityType?: string; entityId?: string },
): Promise<EnsureAccessResult> {
  const admin = supabaseAdmin();
  const cleanEmail = email.trim().toLowerCase();
  const name = (fullName ?? "").trim();

  try {
    // Find an existing auth user (O(1) RPC against GoTrue's email index).
    const { data: existingId } = await admin.rpc("get_user_id_by_email", {
      p_email: cleanEmail,
    });
    let userId = (existingId as string | null) ?? null;

    // No account → create one with a temp password and email it.
    if (!userId) {
      const pw = genTempPassword();
      const { data, error } = await admin.auth.admin.createUser({
        email: cleanEmail,
        password: pw,
        email_confirm: true,
      });
      if (!error && data?.user) {
        await sendWelcomeTempPassword(cleanEmail, name, pw, undefined, opts);
        return { issued: true, reason: "created" };
      }
      // A race may have created the row between the lookup and now — re-resolve
      // and fall through to the reset path rather than failing.
      const { data: raceId } = await admin.rpc("get_user_id_by_email", {
        p_email: cleanEmail,
      });
      userId = (raceId as string | null) ?? null;
      if (!userId) return { issued: false, reason: "failed" };
    }

    // Account exists — only (re)issue a password if they have never signed in,
    // so we never overwrite a password the applicant set themselves.
    const { data: got } = await admin.auth.admin.getUserById(userId);
    if (got?.user?.last_sign_in_at) {
      return { issued: false, reason: "already_has_access" };
    }

    const pw = genTempPassword();
    const { error: updErr } = await admin.auth.admin.updateUserById(userId, {
      password: pw,
    });
    if (updErr) return { issued: false, reason: "failed" };

    await sendWelcomeTempPassword(cleanEmail, name, pw, undefined, opts);
    return { issued: true, reason: "reset" };
  } catch (err) {
    console.error("[portal-access] ensurePortalAccess failed:", err);
    return { issued: false, reason: "failed" };
  }
}
