// Browser-side Supabase client. Uses the public (anon/publishable) key.
// RLS policies are the security boundary.
import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "./types";

/**
 * Build the browser Supabase client. Throws a clear message when either
 * NEXT_PUBLIC_SUPABASE_* env var is missing, rather than letting the SDK
 * crash opaquely later.
 */
export function supabaseBrowser() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set");
  if (!key) throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set");
  return createBrowserClient<Database>(url, key);
}
