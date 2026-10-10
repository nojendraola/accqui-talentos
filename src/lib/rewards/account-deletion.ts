import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";

import { cookies } from "next/headers";
import { identityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { getOwnPartnerAccess } from "@/lib/rewards/partner-access";

// Rewards web account deletion. Order matters:
//  1. The Rewards API closes the member, releases held points and erases direct
//     identifiers. Rent evidence documents are kept under the retention policy;
//     removing them at the end of that period is not yet automatic.
//  2. Only after it confirms a closure is the remaining browser identity state
//     removed. In GCP mode the API deletes the tenant user and this layer clears
//     its cookies. A closure is either 204 or 503 account_deletion_cleanup_pending
//     (closed, with an external cleanup step still pending). Any other failure
//     in step 1 leaves the renter able to retry.
// Anyone with business access is refused: that access is governed by Accqui
// and must be revoked first so a business never loses its only login silently.

// `deleted`, `cleanup_pending` and `session_not_cleared` are all closures: the
// member no longer exists and must not be asked to retry.
export type AccountDeletionOutcome =
  | { status: "deleted" }
  | { status: "cleanup_pending" }
  | { status: "session_not_cleared" }
  | { status: "disabled" | "reauthenticate" | "business_access" | "unavailable" | "unauthenticated" };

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

  let token: string;
  try { token = await rewardsApiBearerCredential(); } catch { return { status: "unauthenticated" }; }

  const access = await getOwnPartnerAccess();
  if (access.state !== "ready") return { status: access.state === "unauthenticated" ? "unauthenticated" : "unavailable" };
  if (access.assignments.some((row) => ["invited", "active", "suspended"].includes(row.status))) {
    return { status: "business_access" };
  }

  let response: Response;
  try {
    response = await rewardsApiFetch(`${origin}/v1/member/account`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { status: "unavailable" };
  }
  let closure: "deleted" | "cleanup_pending" = "deleted";
  if (response.status !== 204) {
    const code = await downstreamCode(response);
    if (code === "recent_auth_required") return { status: "reauthenticate" };
    if (code === "web_account_deletion_unavailable") return { status: "disabled" };
    if (code !== "account_deletion_cleanup_pending") return { status: "unavailable" };
    // Closed, with an external cleanup step still pending: clear the browser
    // state exactly as for a complete deletion.
    closure = "cleanup_pending";
  }

  try {
    const config = identityPlatformSessionConfig(process.env);
    if (!config) throw new Error("Identity Platform sessions are unavailable");
    // The Rewards API has already deleted the tenant identity as part of the
    // confirmed closure. The web owns only its two browser cookies.
    const cookieStore = await cookies();
    cookieStore.delete(config.sessionCookieName);
    cookieStore.delete(config.csrfCookieName);
  } catch {
    // The account is already closed; only this browser's session cookies
    // could not be cleared, and nothing retries that. The renter is told
    // plainly how to clear them rather than shown a false success.
    console.error("Rewards account deletion: account closed but browser session cookies could not be cleared");
    return { status: "session_not_cleared" };
  }
  return { status: closure };
}
