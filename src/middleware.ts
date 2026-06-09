// Supabase SSR session middleware.
//
// REQUIRED by @supabase/ssr to keep auth cookies in sync between the
// browser, server components, and route handlers. Without this, sessions
// set via supabase.auth.setSession() (which HashSessionHandler does after
// magic-link verify) don't properly refresh on subsequent server renders,
// and /portal sees no session → bounces signed-in users back to /auth/signin.
//
// Pattern lifted verbatim from Supabase's official SSR docs:
// https://supabase.com/docs/guides/auth/server-side/nextjs
//
// Critical implementation details:
//   1. The same `response` object created at the start is what we return.
//      Every cookie write goes onto THIS response so the browser receives
//      them. Returning a fresh NextResponse later would drop the cookies.
//   2. `getUser()` (not `getSession()`) — getSession() reads from cookies
//      WITHOUT validating against Supabase, so a forged cookie could pass.
//      getUser() actually checks with Supabase auth server.
//   3. We DON'T redirect or modify the route — middleware only refreshes
//      the session. Route protection happens in pages/route-handlers.

import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({
    request: { headers: request.headers },
  });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  // If env isn't configured (e.g. preview deploy without secrets), skip —
  // pages will handle their own un-authenticated states.
  if (!supabaseUrl || !supabaseKey) return response;

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(toSet) {
        // Critical: write to BOTH request (so subsequent reads within
        // this middleware see updated cookies) AND response (so the
        // browser actually receives them).
        toSet.forEach(({ name, value, options: _options }) => {
          request.cookies.set(name, value);
        });
        response = NextResponse.next({
          request: { headers: request.headers },
        });
        toSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  // Triggers Supabase's session refresh + cookie write if the token is
  // close to expiring. Result intentionally unused — we just need the
  // side effect.
  await supabase.auth.getUser();

  return response;
}

// Run on every request EXCEPT static assets + Next internals. Keep this
// list narrow — middleware runs on every match and adds latency.
export const config = {
  matcher: [
    /*
     * Match all request paths except for:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico, icon files, apple-touch-icon (browser-fetched
     *   asset requests that don't need session refresh)
     * - public/* — robots.txt, sitemap.xml, og images
     * - any file extension (.png, .svg, .css, .js, etc.)
     */
    "/((?!_next/static|_next/image|favicon\\.ico|icon|apple-touch-icon|robots\\.txt|sitemap\\.xml|opengraph-image|.*\\.[a-z0-9]+$).*)",
  ],
};
