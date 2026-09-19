import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import {
  platformWriteFreezeDecision,
  platformWritesFrozen,
} from "@/lib/platform/write-freeze";
import { browserIdentityMode } from "@/lib/auth/browser-identity-mode";

// Refresh Supabase auth cookies on every request so server components
// always see a valid session. Required by @supabase/ssr.
// (Next.js 15 renamed `middleware` → `proxy`.)
export async function proxy(request: NextRequest) {
  const freeze = platformWriteFreezeDecision({
    enabled: platformWritesFrozen(),
    method: request.method,
    pathname: request.nextUrl.pathname,
  });
  if (freeze.blocked) {
    return NextResponse.json(
      {
        error: freeze.reason,
        message: "Accqui is completing scheduled maintenance. Please try again shortly.",
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": "300",
          "X-Accqui-Maintenance": "platform-write-freeze",
        },
      },
    );
  }

  let response = NextResponse.next({ request });

  // In the final Identity Platform mode there is no Supabase cookie to
  // refresh. Dual mode intentionally keeps the existing refresh path until
  // application data access has moved away from Supabase RLS sessions.
  if (browserIdentityMode() === "identity-platform") return response;

  // A fresh clone has no local credentials. Public pages and explicitly
  // development-only design previews must still be inspectable; production
  // keeps failing closed because this branch is unreachable there.
  if (
    process.env.NODE_ENV !== "production" &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
  ) {
    return response;
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(toSet) {
          toSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({ request });
          toSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // IMPORTANT: do not run arbitrary logic between createServerClient and
  // this call. getUser() refreshes the session.
  await supabase.auth.getUser();

  return response;
}

export const config = {
  matcher: [
    // Run on all paths except static assets and image optimisation. `.html`
    // is excluded so static files served from public/ (e.g. Google's
    // site-verification file, which must stay reachable permanently) never go
    // through session-refresh logic.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|html)$).*)",
  ],
};
