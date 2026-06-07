// Server-side Supabase client (Server Components, Route Handlers, Server Actions).
// Uses the public key + cookies for the user's session.
// For privileged operations that need to bypass RLS, use `supabaseAdmin()` instead.
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "./types";

/**
 * Build the SSR Supabase client. Throws a clear message when either env var
 * is missing, rather than letting the SDK crash opaquely later. Matches the
 * guard pattern already used by `supabaseAdmin()`.
 */
export async function supabaseServer() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set");
  if (!key) throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set");

  const cookieStore = await cookies();
  return createServerClient<Database>(url, key, {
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
}
