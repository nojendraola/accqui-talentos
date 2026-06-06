// Sign the applicant out and return them to the landing page.
// POST is used (the portal renders a small <form> that posts here) so a
// stray prefetch or link-crawl can't log anyone out.
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();

  const { origin } = new URL(request.url);
  return NextResponse.redirect(new URL("/", origin), { status: 303 });
}
