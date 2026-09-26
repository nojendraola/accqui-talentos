// Server-side Supabase client (Server Components, Route Handlers, Server Actions).
// Uses the public key + cookies for the user's session.
// For privileged operations that need to bypass RLS, use `supabaseAdmin()` instead.
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { cache } from "react";
import type { Database } from "./types";
import { productSupabasePublicConfig } from "./product-config";
import { createSessionBridge, WEB_SESSION_COOKIE, webSessionStoreEnabled } from "./web-session";
import { supabaseWebSessionStore } from "./web-session-store";

/**
 * Build the SSR Supabase client, memoised with React.cache so multiple calls
 * within the same server-render pass reuse the same instance (avoiding
 * redundant `await cookies()` + `createServerClient` overhead). Each request
 * still gets a fresh client — React.cache is per-render, not global.
 *
 * Throws a clear message when either env var is missing, rather than letting
 * the SDK crash opaquely later.
 */
export const supabaseServer = cache(async () => {
  const config = productSupabasePublicConfig();

  const cookieStore = await cookies();

  // accqui.com behind Firebase Hosting: the session lives server-side and the
  // browser holds only an opaque ID in `__session` (lib/supabase/web-session.ts).
  if (webSessionStoreEnabled()) {
    const secure = process.env.NODE_ENV === "production";
    const bridge = createSessionBridge({
      storageKey: config.cookieName,
      store: supabaseWebSessionStore(),
      jar: {
        get: () => cookieStore.get(WEB_SESSION_COOKIE)?.value,
        set: (id, maxAge) => {
          try {
            cookieStore.set(WEB_SESSION_COOKIE, id, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge });
          } catch {
            // Server Components cannot set cookies; sign-in only happens in actions and routes.
          }
        },
        clear: () => {
          try {
            cookieStore.set(WEB_SESSION_COOKIE, "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
          } catch {
            // As above.
          }
        },
      },
    });
    return createServerClient<Database>(config.url, config.publishableKey, {
      cookieOptions: { name: config.cookieName, path: "/", sameSite: "lax", secure },
      cookies: {
        getAll: () => bridge.getAll(),
        setAll: (toSet) => bridge.setAll(toSet),
      },
    });
  }

  return createServerClient<Database>(config.url, config.publishableKey, {
    cookieOptions: { name: config.cookieName, path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production" },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(toSet) {
        try {
          toSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Components cannot set cookies. Safe to ignore —
          // middleware handles refresh in those flows.
        }
      },
    },
  });
});
