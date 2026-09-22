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
import { authFlowOrigin } from "@/lib/auth/site-origin";
import { productHome, productSurface } from "@/lib/product-surface";

export async function POST(request: Request) {
  const mode = browserIdentityMode();
  if (browserIdentityUsesSupabase(mode)) {
    const supabase = await supabaseServer();
    await supabase.auth.signOut();
  }

  // Production returns to the canonical domain; isolated Netlify previews
  // stay on their trusted deploy URL so acceptance cannot spill into prod.
  const origin = authFlowOrigin(new URL(request.url).origin);
  const response = NextResponse.redirect(new URL(productHome(productSurface()), origin), { status: 303 });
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
