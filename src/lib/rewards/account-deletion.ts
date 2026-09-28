import "server-only";

import { cookies } from "next/headers";
import { browserIdentityMode } from "@/lib/auth/browser-identity-mode";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { identityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

// Rewards web account deletion. Order matters:
//  1. The Rewards API closes the member, releases held points, deletes rent
//     evidence documents and erases direct identifiers (Cloud SQL + GCS).
//  2. Only after it confirms (204) is the remaining browser identity state
//     removed. In GCP mode the API deletes the tenant user and this layer clears
//     its cookies; in legacy Supabase mode this layer deletes the Auth user.
//     A failure in step 1 always leaves the renter able to retry.
// Anyone with business access is refused: that access is governed by Accqui
// and must be revoked first so a business never loses its only login silently.

export type AccountDeletionOutcome =
  | { status: "deleted" }
  | { status: "identity_pending" }
  | { status: "disabled" | "reauthenticate" | "business_access" | "cleanup_pending" | "unavailable" | "unauthenticated" };

export function isRewardsAccountDeletionEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.REWARDS_ACCOUNT_DELETION_ENABLED === "true";
}

function apiOrigin(): string | null {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if ((process.env.NODE_ENV === "production" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function downstreamCode(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as { code?: unknown };
    return typeof body.code === "string" ? body.code : undefined;
  } catch {
    return undefined;
  }
}

export async function deleteRewardsAccount(): Promise<AccountDeletionOutcome> {
  if (!isRewardsAccountDeletionEnabled()) return { status: "disabled" };
  const origin = apiOrigin();
  if (!origin) return { status: "unavailable" };

  const current = await currentBrowserIdentity();
  if (!current.ok) return { status: "unauthenticated" };
  const userId = current.identity.userId;
  let token: string;
  try { token = await rewardsApiBearerCredential(); } catch { return { status: "unauthenticated" }; }

  const accessStore = browserIdentityMode(process.env) === "supabase"
    ? await supabaseServer()
    : supabaseAdmin();
  const access = await accessStore.from("rewards_partner_access")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .in("status", ["invited", "active", "suspended"]);
  if (access.error || access.count === null) return { status: "unavailable" };
  if (access.count > 0) return { status: "business_access" };

  let response: Response;
  try {
    response = await fetch(`${origin}/v1/member/account`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { status: "unavailable" };
  }
  if (response.status !== 204) {
    const code = await downstreamCode(response);
    if (code === "recent_auth_required") return { status: "reauthenticate" };
    if (code === "account_deletion_cleanup_pending") return { status: "cleanup_pending" };
    if (code === "web_account_deletion_unavailable") return { status: "disabled" };
    return { status: "unavailable" };
  }

  try {
    const mode = browserIdentityMode(process.env);
    if (mode === "identity-platform") {
      const config = identityPlatformSessionConfig(process.env);
      if (!config) throw new Error("Identity Platform sessions are unavailable");
      // The Rewards API has already deleted the tenant identity as part of the
      // confirmed closure. The web owns only its two browser cookies.
      const cookieStore = await cookies();
      cookieStore.delete(config.sessionCookieName);
      cookieStore.delete(config.csrfCookieName);
    } else if (mode === "supabase") {
      const { error } = await supabaseAdmin().auth.admin.deleteUser(userId);
      if (error && error.status !== 404) throw error;
      await (await supabaseServer()).auth.signOut().catch(() => undefined);
    } else {
      // Account deletion cannot safely remove two authorities atomically.
      return { status: "identity_pending" };
    }
  } catch {
    // Rewards data is already erased. The sign-in identity is retried by
    // support; the renter is told plainly rather than shown a false success.
    console.error("Rewards account deletion: sign-in identity removal failed");
    return { status: "identity_pending" };
  }
  return { status: "deleted" };
}
