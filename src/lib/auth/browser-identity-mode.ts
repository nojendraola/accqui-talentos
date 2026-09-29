import { productSurfaceFromEnv } from "@/lib/product-surface";

export type BrowserIdentityMode = "supabase" | "dual" | "identity-platform";

export class BrowserIdentityModeConfigurationError extends Error {
  constructor() {
    super("Rent Rewards browser identity mode is not configured.");
    this.name = "BrowserIdentityModeConfigurationError";
  }
}

/**
 * Careers and the combined main surface preserve their established Supabase
 * default. The isolated Rewards surface has no such fallback: an absent or
 * misspelled selector must stop the request instead of silently reopening the
 * retired Supabase authority.
 */
export function browserIdentityMode(
  env: NodeJS.ProcessEnv = process.env,
): BrowserIdentityMode {
  const configured = env.ACCQUI_BROWSER_IDENTITY_MODE?.trim().toLowerCase();
  if (
    configured === "supabase" ||
    configured === "dual" ||
    configured === "identity-platform"
  ) {
    return configured;
  }
  if (productSurfaceFromEnv(env) === "rewards") {
    throw new BrowserIdentityModeConfigurationError();
  }
  return "supabase";
}

export function browserIdentityUsesSupabase(mode: BrowserIdentityMode): boolean {
  return mode !== "identity-platform";
}

export function browserIdentityUsesIdentityPlatform(
  mode: BrowserIdentityMode,
): boolean {
  return mode !== "supabase";
}

export function browserIdentityIdsMatch(
  mode: BrowserIdentityMode,
  supabaseUserId: string,
  identityPlatformUid: string | null,
): boolean {
  return mode !== "dual" ||
    (supabaseUserId.length > 0 && identityPlatformUid === supabaseUserId);
}
