// Sign the applicant out and return them to the landing page.
// POST is used (the portal renders a small <form> that posts here) so a
// stray prefetch or link-crawl can't log anyone out.
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import {
  browserIdentityMode,
  browserIdentityUsesIdentityPlatform,
  browserIdentityUsesSupabase,
} from "@/lib/auth/browser-identity-mode";
import { identityPlatformCookieNames } from "@/lib/auth/identity-platform-config";

export async function POST(request: Request) {
  const mode = browserIdentityMode();
  if (browserIdentityUsesSupabase(mode)) {
    const supabase = await supabaseServer();
    await supabase.auth.signOut();
  }

  // Bug fix: previously used `new URL(request.url).origin`. When the user
  // arrives via a Netlify branch-deploy URL (e.g. main--accqui.netlify.app)
  // request.url has THAT host, so the redirect kept them off the canonical
  // accqui.com. Prefer the env-configured site URL so sign-out always
  // returns to the canonical domain.
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    new URL(request.url).origin;
  const response = NextResponse.redirect(new URL("/", origin), { status: 303 });
  if (browserIdentityUsesIdentityPlatform(mode)) {
    const names = identityPlatformCookieNames();
    response.cookies.set(names.session, "", {
      httpOnly: true,
      secure: names.secure,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    response.cookies.set(names.csrf, "", {
      httpOnly: false,
      secure: names.secure,
      sameSite: "strict",
      path: "/",
      maxAge: 0,
    });
  }
  return response;
}
