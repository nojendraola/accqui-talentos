import "server-only";

import type { DecodedIdToken } from "firebase-admin/auth";

import { identityPlatformTenantAuth } from "@/lib/auth/identity-platform-admin";
import type { IdentityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";

const CREDENTIAL_VERDICTS = new Set([
  "auth/argument-error",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/invalid-id-token",
  "auth/mismatching-tenant-id",
  "auth/missing-issuer",
  "auth/session-cookie-expired",
  "auth/session-cookie-revoked",
  "auth/user-disabled",
  "auth/user-not-found",
]);

export class IdentityPlatformSessionRejectedError extends Error {
  constructor() {
    super("Identity Platform session rejected.");
    this.name = "IdentityPlatformSessionRejectedError";
  }
}

export class IdentityPlatformSessionUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("Identity Platform session verification is unavailable.", { cause });
    this.name = "IdentityPlatformSessionUnavailableError";
  }
}

export interface IdentityPlatformTenantAuthLike {
  verifyIdToken(token: string, checkRevoked?: boolean): Promise<DecodedIdToken>;
  createSessionCookie(
    token: string,
    options: { expiresIn: number },
  ): Promise<string>;
  verifySessionCookie(
    cookie: string,
    checkRevoked?: boolean,
  ): Promise<DecodedIdToken>;
}

export interface IdentityPlatformSessionDeps {
  auth?: IdentityPlatformTenantAuthLike;
  now?: () => number;
}

export interface IdentityPlatformSessionIdentity {
  uid: string;
  verifiedEmail?: string;
}

function isCredentialVerdict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && CREDENTIAL_VERDICTS.has(code);
}

function verifiedIdentity(
  decoded: DecodedIdToken,
  tenantId: string,
): IdentityPlatformSessionIdentity {
  const uid = decoded.uid;
  const tokenTenant = decoded.firebase?.tenant;
  if (!uid || tokenTenant !== tenantId) {
    throw new IdentityPlatformSessionRejectedError();
  }
  const email = decoded.email?.trim().toLowerCase();
  return {
    uid,
    ...(decoded.email_verified === true && email
      ? { verifiedEmail: email }
      : {}),
  };
}

function tenantAuth(
  config: IdentityPlatformSessionConfig,
  deps: IdentityPlatformSessionDeps,
): IdentityPlatformTenantAuthLike {
  return deps.auth ?? identityPlatformTenantAuth(config);
}

/** Exchange a recently issued, tenant-bound ID token for a bounded session. */
export async function createIdentityPlatformSession(
  idToken: string,
  config: IdentityPlatformSessionConfig,
  deps: IdentityPlatformSessionDeps = {},
): Promise<{ cookie: string; uid: string }> {
  try {
    const auth = tenantAuth(config, deps);
    const decoded = await auth.verifyIdToken(idToken, true);
    const identity = verifiedIdentity(decoded, config.tenantId);
    const nowSeconds = Math.floor((deps.now?.() ?? Date.now()) / 1000);
    const authTime = decoded.auth_time;
    if (
      typeof authTime !== "number" ||
      authTime > nowSeconds + 60 ||
      nowSeconds - authTime > config.recentAuthMaxAgeSeconds
    ) {
      throw new IdentityPlatformSessionRejectedError();
    }

    const cookie = await auth.createSessionCookie(idToken, {
      expiresIn: config.sessionTtlMs,
    });
    if (!cookie) throw new IdentityPlatformSessionUnavailableError();
    return { cookie, uid: identity.uid };
  } catch (error) {
    if (error instanceof IdentityPlatformSessionRejectedError) throw error;
    if (error instanceof IdentityPlatformSessionUnavailableError) throw error;
    if (isCredentialVerdict(error)) {
      throw new IdentityPlatformSessionRejectedError();
    }
    throw new IdentityPlatformSessionUnavailableError(error);
  }
}
/** Verify the server cookie against the exact tenant and current revocation state. */
export async function verifyIdentityPlatformSession(
  cookie: string,
  config: IdentityPlatformSessionConfig,
  deps: IdentityPlatformSessionDeps = {},
): Promise<IdentityPlatformSessionIdentity> {
  try {
    const decoded = await tenantAuth(config, deps).verifySessionCookie(cookie, true);
    return verifiedIdentity(decoded, config.tenantId);
  } catch (error) {
    if (error instanceof IdentityPlatformSessionRejectedError) throw error;
    if (isCredentialVerdict(error)) {
      throw new IdentityPlatformSessionRejectedError();
    }
    throw new IdentityPlatformSessionUnavailableError(error);
  }
}
