import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";

import { z } from "zod";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { cookies } from "next/headers";
import { identityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import { verifyIdentityPlatformSession } from "@/lib/auth/identity-platform-session";

const assignment = z.object({
  id: z.uuid(), partner_id: z.uuid(),
  role: z.enum(["owner", "manager", "staff", "readonly"]),
  status: z.enum(["invited", "active", "suspended", "revoked"]),
});
type Failure = { state: "unauthenticated" | "forbidden" | "unavailable" };

function origin(): string {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) throw new Error("Rewards API is not configured");
  const url = new URL(raw);
  if ((process.env.NODE_ENV === "production" && url.protocol !== "https:") ||
      url.username || url.password || url.search || url.hash) {
    throw new Error("Rewards API configuration is invalid");
  }
  return url.origin;
}

async function authenticatedGet(path: string): Promise<Response> {
  return rewardsApiFetch(`${origin()}${path}`, {
    headers: {
      authorization: `Bearer ${await rewardsApiBearerCredential()}`,
      accept: "application/json",
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
}

// Identity Platform authenticates the session and Cloud SQL is the sole source
// of business membership. No Supabase profile or assignment is consulted.
export async function getOwnPartnerAccess(): Promise<Failure | {
  state: "ready"; assignments: z.infer<typeof assignment>[]; hasMore: boolean;
}> {
  try {
    const response = await authenticatedGet("/v1/web/partner-access");
    if (response.status === 401) return { state: "unauthenticated" };
    if (response.status === 403) return { state: "forbidden" };
    if (!response.ok) return { state: "unavailable" };
    const parsed = z.object({
      assignments: z.array(assignment).max(100), hasMore: z.boolean(),
    }).safeParse(await response.json());
    return parsed.success ? { state: "ready", ...parsed.data } : { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}

export async function getAdminPartnerAccessSummary(): Promise<Failure | {
  state: "ready"; counts: { status: string; count: number }[];
}> {
  try {
    const response = await authenticatedGet("/v1/web/admin/partner-access-summary");
    if (response.status === 401) return { state: "unauthenticated" };
    if (response.status === 403) return { state: "forbidden" };
    if (!response.ok) return { state: "unavailable" };
    const parsed = z.object({
      counts: z.array(z.object({ status: z.string(), count: z.number().int().nonnegative() })).max(10),
    }).safeParse(await response.json());
    return parsed.success ? { state: "ready", counts: parsed.data.counts } : { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}

export async function requireRewardsSuperAdmin(): Promise<{
  userId: string; email: string; role: "super_admin";
}> {
  const config = identityPlatformSessionConfig(process.env);
  if (!config) throw new Error("Super-admin access is required.");
  const credential = (await cookies()).get(config.sessionCookieName)?.value;
  if (!credential) throw new Error("Super-admin access is required.");
  const [identity, authority] = await Promise.all([
    verifyIdentityPlatformSession(credential, config), getAdminPartnerAccessSummary(),
  ]);
  if (authority.state !== "ready") {
    throw new Error("Super-admin access is required.");
  }
  return {
    userId: identity.uid,
    email: identity.verifiedEmail ?? "",
    role: "super_admin",
  };
}
