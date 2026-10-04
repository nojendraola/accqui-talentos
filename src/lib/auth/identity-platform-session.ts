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

const UNAVAILABLE_CODES = new Set([
  "auth/insufficient-permission",
  "auth/internal-error",
  "auth/invalid-credential",
  "auth/network-request-failed",
  "auth/too-many-requests",
  "auth/project-not-found",
  "auth/tenant-not-found",
  "app/invalid-credential",
  "app/network-error",
]);
const SESSION_STAGES = new Set([
  "initialize", "verify-id-token", "create-session-cookie", "verify-session-cookie",
]);
type SessionStage = "initialize" | "verify-id-token" | "create-session-cookie" | "verify-session-cookie";

/** Only finite allowlisted values: never retain upstream messages or credentials. */
export class IdentityPlatformSessionUnavailableError extends Error {
  readonly stage: SessionStage | "unknown";
  readonly diagnosticCode: string;

  constructor(cause?: unknown, stage?: SessionStage) {
    super("Identity Platform session verification is unavailable.");
    this.name = "IdentityPlatformSessionUnavailableError";
    this.stage = stage && SESSION_STAGES.has(stage) ? stage : "unknown";
    let code: unknown;
    try {
      if (typeof cause === "object" && cause !== null) code = (cause as { code?: unknown }).code;
    } catch { /* A throwing getter is unknown; never log the thrown value. */ }
    this.diagnosticCode = typeof code === "string" && UNAVAILABLE_CODES.has(code) ? code : "unknown";
  }
}

/** Re-project at the logging boundary; even a mutated error cannot add raw text. */
export function identityPlatformSessionDiagnostic(error: unknown): {
  event: "identity_platform_session_unavailable"; stage: string; code: string;
} {
  let stage = "unknown";
  let code = "unknown";
  try {
    if (error instanceof IdentityPlatformSessionUnavailableError) {
      const candidateStage = error.stage;
      const candidateCode = error.diagnosticCode;
      if (SESSION_STAGES.has(candidateStage)) stage = candidateStage;
      if (UNAVAILABLE_CODES.has(candidateCode)) code = candidateCode;
    }
  } catch { /* No raw cause, message, SDK response or identity is projected. */ }
  return { event: "identity_platform_session_unavailable", stage, code };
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
  let stage: SessionStage = "initialize";
  try {
    const auth = tenantAuth(config, deps);
    stage = "verify-id-token";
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

    stage = "create-session-cookie";
    const cookie = await auth.createSessionCookie(idToken, {
      expiresIn: config.sessionTtlMs,
    });
    if (!cookie) throw new IdentityPlatformSessionUnavailableError(undefined, stage);
    return { cookie, uid: identity.uid };
  } catch (error) {
    if (error instanceof IdentityPlatformSessionRejectedError) throw error;
    if (error instanceof IdentityPlatformSessionUnavailableError) throw error;
    if (isCredentialVerdict(error)) {
      throw new IdentityPlatformSessionRejectedError();
    }
    throw new IdentityPlatformSessionUnavailableError(error, stage);
  }
}
/** Verify the server cookie against the exact tenant and current revocation state. */
export async function verifyIdentityPlatformSession(
  cookie: string,
  config: IdentityPlatformSessionConfig,
  deps: IdentityPlatformSessionDeps = {},
): Promise<IdentityPlatformSessionIdentity> {
  let stage: SessionStage = "initialize";
  try {
    const auth = tenantAuth(config, deps);
    stage = "verify-session-cookie";
    const decoded = await auth.verifySessionCookie(cookie, true);
    return verifiedIdentity(decoded, config.tenantId);
  } catch (error) {
    if (error instanceof IdentityPlatformSessionRejectedError) throw error;
    if (isCredentialVerdict(error)) {
      throw new IdentityPlatformSessionRejectedError();
    }
    throw new IdentityPlatformSessionUnavailableError(error, stage);
  }
}
