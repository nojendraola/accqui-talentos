"use server";

// Custom magic-link sign-in for /portal.
//
// Why we built our own instead of using supabase.auth.signInWithOtp from the
// browser: Supabase's default SMTP is rate-limited (4 emails/hour on free
// tier) and spam-flagged (default from-address is `noreply@mail.app.supabase.io`).
// The user reported magic links never arriving. This action uses the service-
// role admin API to MINT the magic link, then sends it via our verified
// Resend setup from hello@accqui.com — reliable, branded, no rate limits.
//
// Security:
//   • Uses supabaseAdmin (service-role) — bypasses RLS, so anyone could ask
//     for a magic link for any email. That's the standard magic-link UX:
//     enter your email, get a link if the email is real, nobody can sign in
//     who doesn't already have inbox access.
//   • Email is validated server-side before any DB call.
//   • No throw on "user doesn't exist" — we behave identically whether the
//     email is registered or not, preventing user-enumeration.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendMagicLink } from "@/lib/email/resend";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface MagicLinkResult {
  ok: boolean;
  /** A user-facing message — generic so we don't leak whether the email exists. */
  message: string;
}

export async function sendPortalMagicLink(
  email: string,
  redirectPath: string = "/portal",
): Promise<MagicLinkResult> {
  const clean = (email ?? "").trim().toLowerCase();

  if (!clean || !EMAIL_RE.test(clean) || clean.length > 254) {
    return {
      ok: false,
      message: "Please enter a valid email address.",
    };
  }

  // Build the redirect URL from the site origin. Falls back to the production
  // origin when NEXT_PUBLIC_SITE_URL is unset (e.g. during a Netlify build).
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    "https://accqui.com";
  const safePath = redirectPath.startsWith("/") ? redirectPath : `/${redirectPath}`;
  const redirectTo = `${origin}/auth/callback?next=${encodeURIComponent(safePath)}`;

  try {
    const supabase = supabaseAdmin();

    // Mint the magic link. Supabase auto-creates the auth.users row if it
    // doesn't exist — that's how OTP sign-in usually works.
    const { data, error } = await supabase.auth.admin.generateLink({
      type: "magiclink",
      email: clean,
      options: {
        redirectTo,
      },
    });

    if (error) {
      console.error("[signin] generateLink error:", error.message);
      // Still return a friendly success-shaped message to avoid user enumeration.
      return {
        ok: true,
        message:
          "If that email is recognised, we've sent a sign-in link. Check your inbox in a moment.",
      };
    }

    // The link Supabase generates always points at its own /auth/v1/verify
    // endpoint, which then redirects to our redirectTo on success.
    const linkUrl = data?.properties?.action_link;
    if (!linkUrl) {
      console.error("[signin] generateLink returned no action_link");
      return {
        ok: false,
        message:
          "We couldn't generate your sign-in link just now. Please try again in a moment.",
      };
    }

    // Send via Resend (our reliable path, not Supabase's default SMTP).
    await sendMagicLink(clean, linkUrl);

    return {
      ok: true,
      message: "Sign-in link sent. Check your inbox.",
    };
  } catch (err) {
    console.error("[signin] unexpected error:", err);
    return {
      ok: false,
      message:
        "Something went wrong sending your sign-in link. Please try again in a moment.",
    };
  }
}
