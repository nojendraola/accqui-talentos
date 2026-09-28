import "server-only";

import { cookies } from "next/headers";
import { identityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import { verifyIdentityPlatformSession } from "@/lib/auth/identity-platform-session";

export type RewardsApiCredentialFailure = "unauthenticated" | "unavailable";

export class RewardsApiCredentialError extends Error {
  constructor(readonly reason: RewardsApiCredentialFailure) {
    super(reason === "unavailable"
      ? "The identity authority could not be reached."
      : "A current Rewards session is required.");
    this.name = "RewardsApiCredentialError";
  }
}

/**
 * Return the revocation-checked Identity Platform session for a server-to-server
 * Rewards API call. The credential never enters client JavaScript. Rent Rewards
 * has no Supabase session fallback; missing or rejected GCP state fails closed.
 */
export async function rewardsApiBearerCredential(): Promise<string> {
  try {
    const config = identityPlatformSessionConfig(process.env);
    if (!config) throw new RewardsApiCredentialError("unavailable");
    const credential = (await cookies()).get(config.sessionCookieName)?.value;
    if (!credential) throw new RewardsApiCredentialError("unauthenticated");
    await verifyIdentityPlatformSession(credential, config);
    return credential;
  } catch (error) {
    if (error instanceof RewardsApiCredentialError) throw error;
    const name = error instanceof Error ? error.name : "";
    throw new RewardsApiCredentialError(
      name === "IdentityPlatformSessionRejectedError" ? "unauthenticated" : "unavailable",
    );
  }
}
