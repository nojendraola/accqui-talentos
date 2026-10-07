import type { CurrentBrowserIdentity } from "@/lib/auth/current-browser-identity";

// These legacy forms write to Supabase. Shadow mode still reads the Supabase
// authority; its GCP comparison never reaches the caller. Any other selected
// repository or identity mode must have its own write implementation first.
export function portalLegacyWritesAvailable(
  identity: CurrentBrowserIdentity,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const readMode = env.ACCQUI_PORTAL_READ_MODE?.trim() || "supabase";
  return identity.mode === "supabase" && identity.assurance === "supabase" &&
    (readMode === "supabase" || readMode === "shadow");
}
