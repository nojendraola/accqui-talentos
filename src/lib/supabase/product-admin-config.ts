import "server-only";

import { productSurfaceFromEnv } from "@/lib/product-surface";

export function productSupabaseServiceRoleKey(env: NodeJS.ProcessEnv = process.env): string {
  const surface = productSurfaceFromEnv(env);
  if (surface === "rewards") {
    throw new Error("Supabase is not available on the Rent Rewards surface");
  }
  const value = surface === "careers"
    ? env.CAREERS_SUPABASE_SERVICE_ROLE_KEY
    : env.SUPABASE_SERVICE_ROLE_KEY;
  const name = surface === "careers"
    ? "CAREERS_SUPABASE_SERVICE_ROLE_KEY"
    : "SUPABASE_SERVICE_ROLE_KEY";
  const clean = value?.trim();
  if (!clean) throw new Error(`${name} is not set`);
  return clean;
}
