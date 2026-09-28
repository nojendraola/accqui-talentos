import "server-only";

import { cookies } from "next/headers";

import { browserIdentityMode } from "@/lib/auth/browser-identity-mode";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { identityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import { verifyIdentityPlatformSession } from "@/lib/auth/identity-platform-session";
import { supabaseServer } from "@/lib/supabase/server";

export type RewardsApiCredentialFailure = "unauthenticated" | "unavailable";

export class RewardsApiCredentialError extends Error {
  constructor(readonly reason: RewardsApiCredentialFailure) {
    super(
      reason === "unavailable"
        ? "The identity authority could not be reached."
        : "A current Rewards session is required.",
    );
    this.name = "RewardsApiCredentialError";
  }
}

function unavailable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: unknown; name?: unknown };
  return (
    (typeof candidate.status === "number" && candidate.status >= 500) ||
    candidate.name === "AuthRetryableFetchError" ||
    candidate.name === "AuthUnknownError"
  );
}

async function supabaseBearer(expectedUserId?: string): Promise<string> {
  const client = await supabaseServer();
  const readUser = typeof client.auth.getUser === "function"
    ? client.auth.getUser()
    : client.auth.getClaims().then(({ data, error }) => ({
        data: {
          user: typeof data?.claims?.sub === "string"
            ? { id: data.claims.sub, is_anonymous: data.claims.is_anonymous === true }
            : null,
        },
        error,
      }));
  const [user, session] = await Promise.allSettled([
    readUser,
    client.auth.getSession(),
  ]);

  for (const outcome of [user, session]) {
    if (outcome.status === "rejected" && unavailable(outcome.reason)) {
      throw new RewardsApiCredentialError("unavailable");
    }
  }
  if (user.status === "rejected" || session.status === "rejected") {
    throw new RewardsApiCredentialError("unauthenticated");
  }

  const { data: userData, error: userError } = user.value;
  const { data: sessionData, error: sessionError } = session.value;
  if (unavailable(userError) || unavailable(sessionError)) {
    throw new RewardsApiCredentialError("unavailable");
  }

  const subject = userData.user?.id;
  const active = sessionData.session;
  if (
    userError ||
    sessionError ||
    typeof subject !== "string" ||
    userData.user?.is_anonymous === true ||
    !active?.access_token ||
    active.user.id !== subject ||
    (expectedUserId !== undefined && subject !== expectedUserId)
  ) {
    throw new RewardsApiCredentialError("unauthenticated");
  }
  return active.access_token;
}

async function identityPlatformBearer(expectedUserId?: string): Promise<string> {
  try {
    const config = identityPlatformSessionConfig(process.env);
    if (!config) throw new RewardsApiCredentialError("unavailable");
    const credential = (await cookies()).get(config.sessionCookieName)?.value;
    if (!credential) throw new RewardsApiCredentialError("unauthenticated");

    const identity = await verifyIdentityPlatformSession(credential, config);
    if (expectedUserId !== undefined && identity.uid !== expectedUserId) {
      throw new RewardsApiCredentialError("unauthenticated");
    }
    return credential;
  } catch (error) {
    if (error instanceof RewardsApiCredentialError) throw error;
    const name = error instanceof Error ? error.name : "";
    if (name === "IdentityPlatformSessionRejectedError") {
      throw new RewardsApiCredentialError("unauthenticated");
    }
    throw new RewardsApiCredentialError("unavailable");
  }
}

/**
 * Return the already-verified browser credential for a server-to-server
 * Rewards API call. The credential never enters client JavaScript.
 *
 * In dual mode both identities must first resolve to the exact same UID. The
 * GCP session is preferred; the bounded legacy grace path alone forwards the
 * Supabase token. This prevents a caller from choosing the weaker authority.
 */
export async function rewardsApiBearerCredential(): Promise<string> {
  const mode = browserIdentityMode(process.env);
  if (mode === "supabase") return supabaseBearer();

  const current = await currentBrowserIdentity();
  if (!current.ok) {
    throw new RewardsApiCredentialError(
      current.reason === "verification-unavailable" ? "unavailable" : "unauthenticated",
    );
  }

  if (mode === "identity-platform" || current.identity.assurance === "dual") {
    return identityPlatformBearer(current.identity.userId);
  }
  if (current.identity.assurance === "dual-legacy-grace") {
    return supabaseBearer(current.identity.userId);
  }
  throw new RewardsApiCredentialError("unauthenticated");
}
