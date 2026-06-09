// Sign the applicant out and return them to the landing page.
// POST is used (the portal renders a small <form> that posts here) so a
// stray prefetch or link-crawl can't log anyone out.
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();

  // Bug fix: previously used `new URL(request.url).origin`. When the user
  // arrives via a Netlify branch-deploy URL (e.g. main--accqui.netlify.app)
  // request.url has THAT host, so the redirect kept them off the canonical
  // accqui.com. Prefer the env-configured site URL so sign-out always
  // returns to the canonical domain.
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    new URL(request.url).origin;
  return NextResponse.redirect(new URL("/", origin), { status: 303 });
}
