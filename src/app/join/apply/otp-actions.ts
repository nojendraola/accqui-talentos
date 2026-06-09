"use server";

// OTP email verification for /join/apply Step 1.
//
// Two server actions:
//   sendVerificationOtpAction(formData) — mints a 6-digit code, upserts
//     a row in email_otp_codes (hashed + 10-min expiry), and sends the
//     code via Resend using the "otp-code" template. Rate-limited to
//     one send per 60 seconds per email.
//   verifyOtpAction(formData) — checks the code (timing-safe compare),
//     enforces a 5-attempt lockout, creates a Supabase user account on
//     success (idempotent via auth.admin.createUser), stamps
//     applicants.email_verified_at if a draft row exists, then deletes
//     the row.
//
// Why our own table instead of supabase.auth.signInWithOtp:
//   - Lets us deliver via Resend (verified mail.accqui.com), not Supabase's
//     default SMTP (rate-limited + spam-flagged in our project).
//   - Lets the OTP template live in /admin/email-templates with override +
//     audit + send-test.
//
// Why sha256 + pepper instead of bcrypt:
//   - 6-digit codes are short-lived (10 min) and never re-used.
//   - sha256 is sub-millisecond in serverless; bcrypt would add hundreds of
//     ms per attempt and offer no meaningful uplift here.
//
// Pepper:
//   - OTP_PEPPER env var (any random secret) prevents trivial rainbow-table
//     hashes of "000000".."999999". Falls back to empty string if missing
//     (still functional — the hash just becomes guessable from outside if
//     the DB ever leaks, which is acceptable given the 10-min TTL and 5-
//     attempt cap).

import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { sendOtpCode } from "@/lib/email/resend";
import { supabaseAdmin } from "@/lib/supabase/admin";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

export interface OtpResult {
  ok: boolean;
  /** User-facing message. Generic on failure to avoid enumeration. */
  message: string;
  /** Present only on successful verify. */
  verified?: boolean;
}

function validateEmail(raw: unknown): string | null {
  const e = String(raw ?? "").trim().toLowerCase();
  if (!e || !EMAIL_RE.test(e) || e.length > 254) return null;
  return e;
}

function hashCode(code: string): string {
  const pepper = process.env.OTP_PEPPER ?? "";
  return createHash("sha256").update(code + pepper).digest("hex");
}

function genCode(): string {
  // randomInt(0, 1_000_000) gives 0..999999; pad to a 6-char string.
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/**
 * Send a 6-digit verification code to `email`. Rate-limited; subject to
 * MAX_ATTEMPTS reset (the row's `attempts` counter resets to 0 on every
 * fresh send).
 */
export async function sendVerificationOtpAction(
  formData: FormData,
): Promise<OtpResult> {
  const email = validateEmail(formData.get("email"));
  if (!email) {
    return { ok: false, message: "Please enter a valid email address." };
  }

  const admin = supabaseAdmin();

  // Cooldown check — refuse if a previous send was under 60s ago.
  const { data: existing } = await admin
    .from("email_otp_codes")
    .select("last_sent_at")
    .eq("email", email)
    .maybeSingle();

  if (existing?.last_sent_at) {
    const sinceLast = Date.now() - new Date(existing.last_sent_at).getTime();
    if (sinceLast < RESEND_COOLDOWN_MS) {
      const wait = Math.ceil((RESEND_COOLDOWN_MS - sinceLast) / 1000);
      return {
        ok: false,
        message: `Please wait ${wait}s before requesting another code.`,
      };
    }
  }

  const code = genCode();
  const code_hash = hashCode(code);
  const expires_at = new Date(Date.now() + CODE_TTL_MS).toISOString();
  const last_sent_at = new Date().toISOString();

  // Upsert the row — fresh attempts counter, new code, new expiry.
  const { error: upsertError } = await admin
    .from("email_otp_codes")
    .upsert(
      { email, code_hash, expires_at, last_sent_at, attempts: 0 },
      { onConflict: "email" },
    );

  if (upsertError) {
    console.error("[otp] upsert failed:", upsertError.message);
    return {
      ok: false,
      message: "We couldn't issue a code. Please try again in a moment.",
    };
  }

  try {
    await sendOtpCode(email, code, 10);
  } catch (err) {
    console.error("[otp] sendOtpCode failed:", err);
    return {
      ok: false,
      message: "We couldn't email your code. Please try again.",
    };
  }

  return { ok: true, message: "Code sent. Check your inbox." };
}

/**
 * Verify a 6-digit code against an in-flight email_otp_codes row.
 * On success: creates a Supabase user (idempotent), stamps the existing
 * applicants draft (if any) with email_verified_at, deletes the row.
 */
export async function verifyOtpAction(
  formData: FormData,
): Promise<OtpResult> {
  const email = validateEmail(formData.get("email"));
  if (!email) {
    return { ok: false, message: "Please enter a valid email address." };
  }

  const code = String(formData.get("code") ?? "").trim();
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, message: "Please enter the 6-digit code." };
  }

  const admin = supabaseAdmin();

  // Look up the in-flight row.
  const { data: row, error: readError } = await admin
    .from("email_otp_codes")
    .select("code_hash, expires_at, attempts")
    .eq("email", email)
    .maybeSingle();

  if (readError) {
    console.error("[otp] read failed:", readError.message);
    return { ok: false, message: "Verification failed. Please try again." };
  }

  if (!row) {
    return {
      ok: false,
      message: "No code on file for that email. Request a new one.",
    };
  }

  // Lockout — too many wrong attempts. Wipe the row so they must request again.
  if (row.attempts >= MAX_ATTEMPTS) {
    await admin.from("email_otp_codes").delete().eq("email", email);
    return {
      ok: false,
      message: "Too many attempts. Request a new code.",
    };
  }

  // Expiry — wipe + ask for a new one.
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await admin.from("email_otp_codes").delete().eq("email", email);
    return {
      ok: false,
      message: "That code has expired. Request a new one.",
    };
  }

  // Timing-safe compare.
  const candidate = Buffer.from(hashCode(code), "hex");
  const stored = Buffer.from(row.code_hash, "hex");
  const same =
    candidate.length === stored.length &&
    timingSafeEqual(candidate, stored);

  if (!same) {
    // Increment attempts, surface remaining count.
    const newAttempts = row.attempts + 1;
    await admin
      .from("email_otp_codes")
      .update({ attempts: newAttempts })
      .eq("email", email);

    const left = MAX_ATTEMPTS - newAttempts;
    if (left <= 0) {
      await admin.from("email_otp_codes").delete().eq("email", email);
      return { ok: false, message: "Too many attempts. Request a new code." };
    }
    return {
      ok: false,
      message: `Incorrect code. ${left} attempt${left === 1 ? "" : "s"} left.`,
    };
  }

  // ─── Success path ────────────────────────────────────────────────────────

  // Create or find the Supabase user (idempotent — if they already exist,
  // we treat that as success). email_confirm=true marks the address as
  // verified in Supabase's own auth table.
  try {
    const { error: createErr } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
    });
    if (createErr) {
      // "User already registered" is fine — that's our idempotent path.
      const msg = createErr.message ?? "";
      const isExisting =
        /already (registered|exists)/i.test(msg) ||
        /duplicate/i.test(msg);
      if (!isExisting) {
        console.error("[otp] createUser failed:", msg);
        // Don't block the user — verification still succeeded. They can
        // sign in via password reset later if account setup hiccups.
      }
    }
  } catch (err) {
    console.error("[otp] createUser threw (non-fatal):", err);
  }

  // Stamp the draft applicant row (if one exists for this email yet) with
  // email_verified_at. If no row exists, Step 1's saveDraft will create it
  // next and inherit verified state from the wizard's client memory.
  const { error: stampErr } = await admin
    .from("applicants")
    .update({ email_verified_at: new Date().toISOString() })
    .eq("email", email)
    .eq("draft", true);
  if (stampErr) {
    console.error("[otp] stamp applicants.email_verified_at:", stampErr.message);
  }

  // Burn the OTP row.
  await admin.from("email_otp_codes").delete().eq("email", email);

  return { ok: true, verified: true, message: "Email verified." };
}
