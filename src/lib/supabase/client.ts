// Browser-side Supabase client. Uses the public (anon/publishable) key.
// RLS policies are the security boundary.
import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "./types";
import { productSupabasePublicConfig } from "./product-config";

/**
 * Build the browser Supabase client. Throws a clear message when either
 * NEXT_PUBLIC_SUPABASE_* env var is missing, rather than letting the SDK
 * crash opaquely later.
 */
export function supabaseBrowser() {
  // Keep every public variable as a direct process.env access so Next can
  // inline only the selected deployment's browser-safe values.
  const config = productSupabasePublicConfig({
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: process.env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_CAREERS_SUPABASE_URL: process.env.NEXT_PUBLIC_CAREERS_SUPABASE_URL,
    NEXT_PUBLIC_CAREERS_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_CAREERS_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_CAREERS_SUPABASE_COOKIE_NAME: process.env.NEXT_PUBLIC_CAREERS_SUPABASE_COOKIE_NAME,
    NEXT_PUBLIC_REWARDS_SUPABASE_URL: process.env.NEXT_PUBLIC_REWARDS_SUPABASE_URL,
    NEXT_PUBLIC_REWARDS_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_REWARDS_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_REWARDS_SUPABASE_COOKIE_NAME: process.env.NEXT_PUBLIC_REWARDS_SUPABASE_COOKIE_NAME,
  });
  return createBrowserClient<Database>(config.url, config.publishableKey, {
    cookieOptions: { name: config.cookieName, path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production" },
  });
}
