import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import {
  platformWriteFreezeDecision,
  platformWritesFrozen,
} from "@/lib/platform/write-freeze";
import { browserIdentityMode } from "@/lib/auth/browser-identity-mode";
import {
  assertProductSurfaceConfiguration,
  mainRewardsRoutes,
  productCanonicalOrigin,
  productRouteDecision,
} from "@/lib/product-surface";
import { productSupabasePublicConfig } from "@/lib/supabase/product-config";
import { createSessionBridge, WEB_SESSION_COOKIE, webSessionStoreEnabled } from "@/lib/supabase/web-session";
import { supabaseWebSessionStore } from "@/lib/supabase/web-session-store";

// Refresh Supabase auth cookies on every request so server components
// always see a valid session. Required by @supabase/ssr.
// (Next.js 15 renamed `middleware` → `proxy`.)
export async function proxy(request: NextRequest) {
  const surface = assertProductSurfaceConfiguration(process.env);
  const route = productRouteDecision(surface, request.nextUrl.pathname, {
    mainRewards: mainRewardsRoutes(process.env),
    rewardsOrigin: productCanonicalOrigin({ ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_REWARDS_SITE_URL: process.env.NEXT_PUBLIC_REWARDS_SITE_URL }),
    search: request.nextUrl.search,
  });
  if (route.action === "not-found") {
    return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (route.action === "redirect") {
    return NextResponse.redirect(new URL(route.location, request.url), 307);
  }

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

  // The OAuth callback owns the one-time PKCE verifier cookie. Refreshing an
  // incomplete session before the callback exchanges its code can consume or
  // clear that verifier and send the customer back to sign-in. The callback
  // route performs the verified exchange itself.
  if (request.nextUrl.pathname === "/auth/callback") return response;

  // In the final Identity Platform mode there is no Supabase cookie to
  // refresh. Dual mode intentionally keeps the existing refresh path until
  // application data access has moved away from Supabase RLS sessions.
  if (browserIdentityMode() === "identity-platform") return response;

  // A fresh clone has no local credentials. Public pages and explicitly
  // development-only design previews must still be inspectable; production
  // keeps failing closed because this branch is unreachable there.
  let supabaseConfig;
  try {
    supabaseConfig = productSupabasePublicConfig();
  } catch (error) {
    if (process.env.NODE_ENV !== "production") return response;
    throw error;
  }

  const secure = process.env.NODE_ENV === "production";
  // accqui.com behind Firebase Hosting keeps the session server-side, keyed by
  // the opaque ID in `__session` (lib/supabase/web-session.ts). Same adapter as
  // supabaseServer(), so accqui.com and the direct address behave identically.
  const bridge = webSessionStoreEnabled()
    ? createSessionBridge({
        storageKey: supabaseConfig.cookieName,
        store: supabaseWebSessionStore(),
        jar: {
          get: () => request.cookies.get(WEB_SESSION_COOKIE)?.value,
          set: (id, maxAge) => {
            request.cookies.set(WEB_SESSION_COOKIE, id);
            response = NextResponse.next({ request });
            response.cookies.set(WEB_SESSION_COOKIE, id, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge });
          },
          clear: () => {
            request.cookies.delete(WEB_SESSION_COOKIE);
            response = NextResponse.next({ request });
            response.cookies.set(WEB_SESSION_COOKIE, "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
          },
        },
      })
    : null;

  const supabase = createServerClient(
    supabaseConfig.url,
    supabaseConfig.publishableKey,
    {
      cookieOptions: { name: supabaseConfig.cookieName, path: "/", sameSite: "lax", secure },
      cookies: bridge
        ? {
            getAll: () => bridge.getAll(),
            setAll: (toSet) => bridge.setAll(toSet),
          }
        : {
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
