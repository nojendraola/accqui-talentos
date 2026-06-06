// Browser-side Supabase client. Uses the public (anon/publishable) key.
// RLS policies are the security boundary.
import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "./types";

export function supabaseBrowser() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}
