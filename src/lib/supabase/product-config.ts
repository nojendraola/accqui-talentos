import { productCookieName, productSurfaceFromEnv } from "@/lib/product-surface";

type SupabaseProductEnv = NodeJS.ProcessEnv;

export type ProductSupabasePublicConfig = {
  url: string;
  publishableKey: string;
  cookieName: string;
};

function required(value: string | undefined, name: string): string {
  const clean = value?.trim();
  if (!clean) throw new Error(`${name} is not set`);
  return clean;
}

function firebaseHostingCookieName(
  value: string | undefined,
  variable: string,
): string | null {
  const clean = value?.trim();
  if (!clean) return null;
  if (clean !== "__session") {
    throw new Error(`${variable} must be __session when Firebase Hosting forwards authentication cookies`);
  }
  return clean;
}

export function productSupabasePublicConfig(env: SupabaseProductEnv = process.env): ProductSupabasePublicConfig {
  const surface = productSurfaceFromEnv(env);
  const url = surface === "careers"
    ? env.NEXT_PUBLIC_CAREERS_SUPABASE_URL
    : surface === "rewards"
      ? env.NEXT_PUBLIC_REWARDS_SUPABASE_URL
      : env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = surface === "careers"
    ? env.NEXT_PUBLIC_CAREERS_SUPABASE_PUBLISHABLE_KEY
    : surface === "rewards"
      ? env.NEXT_PUBLIC_REWARDS_SUPABASE_PUBLISHABLE_KEY
      : env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const prefix = surface === "careers"
    ? "NEXT_PUBLIC_CAREERS_SUPABASE"
    : surface === "rewards"
      ? "NEXT_PUBLIC_REWARDS_SUPABASE"
      : "NEXT_PUBLIC_SUPABASE";
  const resolvedUrl = required(url, `${prefix}_URL`);
  let cookieName = productCookieName(surface, "supabase", env.NODE_ENV === "production");
  const hostingCookieName = surface === "careers"
    ? firebaseHostingCookieName(
        env.NEXT_PUBLIC_CAREERS_SUPABASE_COOKIE_NAME,
        "NEXT_PUBLIC_CAREERS_SUPABASE_COOKIE_NAME",
      )
    : surface === "rewards"
      ? firebaseHostingCookieName(
          env.NEXT_PUBLIC_REWARDS_SUPABASE_COOKIE_NAME,
          "NEXT_PUBLIC_REWARDS_SUPABASE_COOKIE_NAME",
        )
      : null;
  if (hostingCookieName) cookieName = hostingCookieName;
  if (surface === "main") {
    // Preserve Supabase's established default storage key on the existing
    // accqui.com deployment so this isolation release does not sign out its
    // current users.
    try { cookieName = `sb-${new URL(resolvedUrl).hostname.split(".")[0]}-auth-token`; } catch {}
  }
  return {
    url: resolvedUrl,
    publishableKey: required(publishableKey, `${prefix}_PUBLISHABLE_KEY`),
    cookieName,
  };
}
