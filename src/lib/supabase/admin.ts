// Admin Supabase client — uses the service-role key and BYPASSES RLS.
// NEVER expose to the browser. Only call from Server Components, Route
// Handlers, or Server Actions where access is already gated by user role.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";

export function supabaseAdmin() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  }
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: { autoRefreshToken: false, persistSession: false },
    },
  );
}
