// Magic-link callback. Supabase sends the applicant here with a one-time
// `code` in the query string; we swap it for a session (which @supabase/ssr
// writes into the auth cookies) and then forward them to `next` (the portal).
//
// Flow: SignInForm → email link → /auth/callback?code=…&next=/portal → /portal
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");

  // Same fix as signout: redirect back to the canonical site URL, not
  // whatever Netlify branch URL the request arrived on. This matters for
  // OAuth callbacks coming back through Netlify's deploy aliases.
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    new URL(request.url).origin;

  // Only allow same-site relative redirects to avoid an open-redirect.
  const nextParam = searchParams.get("next");
  const next = nextParam && nextParam.startsWith("/") ? nextParam : "/portal";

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
