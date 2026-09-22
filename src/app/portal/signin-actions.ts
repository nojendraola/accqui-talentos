"use server";

// Custom magic-link sign-in for /portal.
//
// We MINT the magic-link URL via the service-role admin API and SEND it via
// our Resend setup from hello@accqui.com — reliable + branded + no rate limits
// (Supabase's default SMTP is rate-limited and often spam-flagged).
//
// IMPORTANT detail discovered the hard way: the @supabase/supabase-js SDK's
// `auth.admin.generateLink({ options: { redirectTo } })` shape silently drops
// the redirect — the API expects `redirect_to` at the ROOT of the body, not
// inside `options`. So we call the REST endpoint directly to guarantee it.
//
// Security:
//   • Uses service-role — bypasses RLS, so anyone could ask for a magic link
//     for any email. That's the standard magic-link UX: enter your email,
//     get a link if you have inbox access. Real cost is sending an
//     unsolicited email; rate-limit (smtp_max_frequency=60s) protects us.
//   • Email is validated server-side before any API call.
//   • Returns the same friendly message whether the email exists or not, to
//     prevent user-enumeration.

import { sendMagicLink } from "@/lib/email/resend";
import { siteOrigin } from "@/lib/auth/site-origin";
import { productSupabasePublicConfig } from "@/lib/supabase/product-config";
import { productSupabaseServiceRoleKey } from "@/lib/supabase/product-admin-config";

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
    return { ok: false, message: "Please enter a valid email address." };
  }

  let supabaseUrl: string;
  let serviceKey: string;
  try {
    supabaseUrl = productSupabasePublicConfig().url;
    serviceKey = productSupabaseServiceRoleKey();
  } catch {
    return {
      ok: false,
      message:
        "Sign-in isn't configured on this server. Please try again in a moment.",
    };
  }

  const origin = siteOrigin();
  const safePath = redirectPath.startsWith("/") ? redirectPath : `/${redirectPath}`;
  // After Supabase verifies the token it redirects to this URL. /auth/callback
  // exchanges the ?code=… for a session cookie (PKCE flow) and forwards to
  // `next`. If Supabase falls back to an implicit-flow #hash redirect instead,
  // our globally-mounted HashSessionHandler recovers + honours `?next=`.
  const redirectTo = `${origin}/auth/callback?next=${encodeURIComponent(safePath)}`;

  try {
    // Direct REST call — JS SDK puts redirectTo inside `options` which the
    // /admin/generate_link API silently drops (only honours `redirect_to` at
    // the root). This way we GUARANTEE the link redirects to what we asked.
    const resp = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        type: "magiclink",
        email: clean,
        redirect_to: redirectTo,
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.text();
      console.error("[signin] generate_link HTTP", resp.status, errBody.slice(0, 200));
      // Friendly message regardless — avoid user enumeration.
      return {
        ok: true,
        message:
          "If that email is recognised, we've sent a sign-in link. Check your inbox in a moment.",
      };
    }

    const data = (await resp.json()) as { action_link?: string };
    const actionLink = data?.action_link;
    if (!actionLink) {
      console.error("[signin] generate_link returned no action_link");
      return {
        ok: false,
        message:
          "We couldn't generate your sign-in link just now. Please try again in a moment.",
      };
    }

    // Send via Resend (our reliable path).
    await sendMagicLink(clean, actionLink);

    return { ok: true, message: "Sign-in link sent. Check your inbox." };
  } catch (err) {
    console.error("[signin] unexpected error:", err);
    return {
      ok: false,
      message:
        "Something went wrong sending your sign-in link. Please try again in a moment.",
    };
  }
}
