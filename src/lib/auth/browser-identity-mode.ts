export type BrowserIdentityMode = "supabase" | "dual" | "identity-platform";

/**
 * Browser authentication is deliberately Supabase unless an exact supported
 * value is configured. Misspellings therefore cannot activate a migration
 * path accidentally.
 */
export function browserIdentityMode(
  env: NodeJS.ProcessEnv = process.env,
): BrowserIdentityMode {
  const configured = env.ACCQUI_BROWSER_IDENTITY_MODE?.trim().toLowerCase();
  return configured === "dual" || configured === "identity-platform"
    ? configured
    : "supabase";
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
