// Admin Supabase client — uses the service-role key and BYPASSES RLS.
// NEVER expose to the browser. Only call from Server Components, Route
// Handlers, or Server Actions where access is already gated by user role.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { productSupabasePublicConfig } from "./product-config";
import { productSupabaseServiceRoleKey } from "./product-admin-config";

export function supabaseAdmin() {
  const config = productSupabasePublicConfig();
  return createClient<Database>(
    config.url,
    productSupabaseServiceRoleKey(),
    {
      auth: { autoRefreshToken: false, persistSession: false },
    },
  );
}
