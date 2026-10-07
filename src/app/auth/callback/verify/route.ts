// Magic-link callback. Supabase sends the applicant here with a one-time
// `code` in the query string; we swap it for a session (which @supabase/ssr
// writes into the auth cookies) and then forward them to `next` (the portal).
//
// Flow: SignInForm → email link → /auth/callback?code=…&next=/portal → /portal
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { safeNext } from "@/lib/auth/safe-next";
import { authFlowOrigin } from "@/lib/auth/site-origin";
import { browserIdentityMode } from "@/lib/auth/browser-identity-mode";
import { identityPlatformCallbackDecision } from "@/lib/auth/end-user-auth-flow";
import { productSignedInHome, productSurface } from "@/lib/product-surface";
import { recoveryActionNext } from "@/lib/auth/recovery-navigation";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");

  // Production remains canonical while isolated Netlify previews return to
  // their own trusted DEPLOY_PRIME_URL. Never infer authority from Host or
  // X-Forwarded-Host headers.
  // Netlify may expose the immutable deploy hostname in request.url even when
  // the browser entered through deploy-preview-N--accqui.netlify.app. Carry
  // that original browser origin through the OAuth callback and revalidate it
  // here so the session cookie and final redirect remain on the same host.
  const origin = authFlowOrigin(
    searchParams.get("returnOrigin") ?? new URL(request.url).origin,
  );

  // Only allow same-site relative redirects to avoid an open-redirect. This
  // gate is shared with the auth actions, pages and hash handler — the local
  // copy that stood here accepted anything starting with "/", which passed
  // "//evil.com" and "/\evil.com" straight through to line 35's
  // new URL(next, origin). Resolve against the SAME origin we redirect to.
  const home = productSignedInHome(productSurface());
  const next = safeNext(searchParams.get("next"), origin, home);

  const mode = browserIdentityMode();
  const callback = identityPlatformCallbackDecision(
    mode,
    searchParams.get("mode") ?? undefined,
    searchParams.get("oobCode") ?? undefined,
    { next: recoveryActionNext(searchParams.get("next") ?? undefined, searchParams.get("continueUrl") ?? undefined, origin), origin },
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
    return NextResponse.redirect(new URL(`${home}?error=auth`, origin));
  }

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return NextResponse.redirect(new URL(`${home}?error=auth`, origin));
  }

  return NextResponse.redirect(new URL(next, origin));
}
