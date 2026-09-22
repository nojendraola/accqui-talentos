// Magic-link callback. Supabase sends the applicant here with a one-time
// `code` in the query string; we swap it for a session (which @supabase/ssr
// writes into the auth cookies) and then forward them to `next` (the portal).
//
// Flow: SignInForm → email link → /auth/callback?code=…&next=/portal → /portal
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { safeNext } from "@/lib/auth/safe-next";
import { browserIdentityMode } from "@/lib/auth/browser-identity-mode";
import { identityPlatformCallbackDecision } from "@/lib/auth/end-user-auth-flow";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");

  // Same fix as signout: redirect back to the canonical site URL, not
  // whatever Netlify branch URL the request arrived on. This matters for
  // OAuth callbacks coming back through Netlify's deploy aliases.
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    new URL(request.url).origin;

  // Only allow same-site relative redirects to avoid an open-redirect. This
  // gate is shared with the auth actions, pages and hash handler — the local
  // copy that stood here accepted anything starting with "/", which passed
  // "//evil.com" and "/\evil.com" straight through to line 35's
  // new URL(next, origin). Resolve against the SAME origin we redirect to.
  const next = safeNext(searchParams.get("next"), origin);

  const mode = browserIdentityMode();
  const callback = identityPlatformCallbackDecision(
    mode,
    searchParams.get("mode") ?? undefined,
    searchParams.get("oobCode") ?? undefined,
  );
  if (callback.kind === "redirect") {
    return NextResponse.redirect(new URL(callback.path, origin));
  }

  // Identity Platform uses the browser adapter plus the same-origin session
  // endpoint and has no Supabase PKCE code to exchange. Refuse stale or forged
  // Supabase callbacks once that final mode is explicitly selected.
  if (mode === "identity-platform") {
    return NextResponse.redirect(new URL("/auth/signin?error=auth", origin));
  }

  if (!code) {
    return NextResponse.redirect(new URL("/portal?error=auth", origin));
  }

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return NextResponse.redirect(new URL("/portal?error=auth", origin));
  }

  return NextResponse.redirect(new URL(next, origin));
}
