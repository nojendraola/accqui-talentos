"use client";

import type { IdentityPlatformBrowserPublicConfig } from "@/lib/auth/browser-identity-types";
import { recoveryHref } from "@/lib/auth/recovery-navigation";

const IDENTITY_TOOLKIT_ORIGIN = "https://identitytoolkit.googleapis.com";
const SESSION_ENDPOINT = "/api/auth/identity-platform/session";
const ACCOUNT_DELETION_ENDPOINT = "/api/rewards/account-deletion";
const MAX_TOKEN_LENGTH = 16_384;

export class BrowserIdentityError extends Error {
  constructor() {
    super("Unable to sign in.");
    this.name = "BrowserIdentityError";
  }
}

interface IdentityToolkitResponse {
  idToken?: unknown;
  requestType?: unknown;
}

export interface BrowserIdentityDependencies {
  fetch?: typeof fetch;
  origin?: string;
}

function requestFetch(deps: BrowserIdentityDependencies): typeof fetch {
  return deps.fetch ?? fetch;
}

function currentOrigin(deps: BrowserIdentityDependencies): string {
  if (deps.origin) return new URL(deps.origin).origin;
  if (typeof window === "undefined") throw new BrowserIdentityError();
  return window.location.origin;
}

async function jsonOrNull(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function verifiedIdToken(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length < 20 ||
    value.length > MAX_TOKEN_LENGTH ||
    value.split(".").length !== 3
  ) {
    throw new BrowserIdentityError();
  }
  return value;
}

function verifiedOobCode(value: string): string {
  if (
    value.length < 6 ||
    value.length > 4_096 ||
    value.trim() !== value ||
    /[\u0000-\u0020\u007f]/.test(value)
  ) {
    throw new BrowserIdentityError();
  }
  return value;
}

async function identityToolkitRequest(
  operation: "signInWithPassword" | "signInWithIdp",
  config: IdentityPlatformBrowserPublicConfig,
  body: Record<string, unknown>,
  deps: BrowserIdentityDependencies,
): Promise<string> {
  let response: Response;
  try {
    response = await requestFetch(deps)(
      `${IDENTITY_TOOLKIT_ORIGIN}/v1/accounts:${operation}?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        referrerPolicy: "no-referrer",
      },
    );
  } catch {
    throw new BrowserIdentityError();
  }

  const payload = (await jsonOrNull(response)) as IdentityToolkitResponse | null;
  if (!response.ok || !payload) throw new BrowserIdentityError();
  return verifiedIdToken(payload.idToken);
}

async function identityToolkitActionRequest(
  operation: "sendOobCode" | "resetPassword",
  config: IdentityPlatformBrowserPublicConfig,
  body: Record<string, unknown>,
  deps: BrowserIdentityDependencies,
): Promise<IdentityToolkitResponse> {
  let response: Response;
  try {
    response = await requestFetch(deps)(
      `${IDENTITY_TOOLKIT_ORIGIN}/v1/accounts:${operation}?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        referrerPolicy: "no-referrer",
      },
    );
  } catch {
    throw new BrowserIdentityError();
  }

  const payload = (await jsonOrNull(response)) as IdentityToolkitResponse | null;
  if (!response.ok || !payload) throw new BrowserIdentityError();
  return payload;
}

export function signInWithIdentityPlatformPassword(
  config: IdentityPlatformBrowserPublicConfig,
  email: string,
  password: string,
  deps: BrowserIdentityDependencies = {},
): Promise<string> {
  return identityToolkitRequest(
    "signInWithPassword",
    config,
    {
      email,
      password,
      returnSecureToken: true,
      tenantId: config.tenantId,
    },
    deps,
  );
}

export function signInWithIdentityPlatformGoogleCredential(
  config: IdentityPlatformBrowserPublicConfig,
  googleIdToken: string,
  deps: BrowserIdentityDependencies = {},
): Promise<string> {
  const credential = verifiedIdToken(googleIdToken);
  const postBody = new URLSearchParams({
    id_token: credential,
    providerId: "google.com",
  }).toString();

  return identityToolkitRequest(
    "signInWithIdp",
    config,
    {
      requestUri: currentOrigin(deps),
      postBody,
      returnIdpCredential: false,
      returnSecureToken: true,
      tenantId: config.tenantId,
    },
    deps,
  );
}

export async function requestIdentityPlatformPasswordReset(
  config: IdentityPlatformBrowserPublicConfig,
  email: string,
  deps: BrowserIdentityDependencies = {},
  nextPath?: string,
): Promise<void> {
  await identityToolkitActionRequest(
    "sendOobCode",
    config,
    {
      requestType: "PASSWORD_RESET",
      email,
      tenantId: config.tenantId,
      ...(nextPath === undefined ? {} : { continueUrl: `${currentOrigin(deps)}${recoveryHref("/auth/reset", nextPath, currentOrigin(deps))}` }),
    },
    deps,
  );
}

function resetCodeBody(
  config: IdentityPlatformBrowserPublicConfig,
  oobCode: string,
  newPassword?: string,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    oobCode: verifiedOobCode(oobCode),
    tenantId: config.tenantId,
  };
  if (newPassword !== undefined) {
    if (newPassword.length < 8 || newPassword.length > 200) {
      throw new BrowserIdentityError();
    }
    body.newPassword = newPassword;
  }
  return body;
}

export async function verifyIdentityPlatformPasswordResetCode(
  config: IdentityPlatformBrowserPublicConfig,
  oobCode: string,
  deps: BrowserIdentityDependencies = {},
): Promise<void> {
  const payload = await identityToolkitActionRequest(
    "resetPassword",
    config,
    resetCodeBody(config, oobCode),
    deps,
  );
  if (payload.requestType !== "PASSWORD_RESET") throw new BrowserIdentityError();
}

export async function confirmIdentityPlatformPasswordReset(
  config: IdentityPlatformBrowserPublicConfig,
  oobCode: string,
  newPassword: string,
  deps: BrowserIdentityDependencies = {},
): Promise<void> {
  const payload = await identityToolkitActionRequest(
    "resetPassword",
    config,
    resetCodeBody(config, oobCode, newPassword),
    deps,
  );
  if (payload.requestType !== "PASSWORD_RESET") throw new BrowserIdentityError();
}

export async function establishIdentityPlatformBrowserSession(
  idToken: string,
  deps: BrowserIdentityDependencies = {},
): Promise<void> {
  const credential = verifiedIdToken(idToken);
  const request = requestFetch(deps);

  let csrfResponse: Response;
  try {
    csrfResponse = await request(SESSION_ENDPOINT, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new BrowserIdentityError();
  }
  const csrfPayload = (await jsonOrNull(csrfResponse)) as
    | { csrfToken?: unknown }
    | null;
  const csrfToken = csrfPayload?.csrfToken;
  if (
    !csrfResponse.ok ||
    typeof csrfToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(csrfToken)
  ) {
    throw new BrowserIdentityError();
  }

  let sessionResponse: Response;
  try {
    sessionResponse = await request(SESSION_ENDPOINT, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ idToken: credential }),
    });
  } catch {
    throw new BrowserIdentityError();
  }
  if (!sessionResponse.ok) throw new BrowserIdentityError();
}

export async function clearIdentityPlatformBrowserSession(
  deps: BrowserIdentityDependencies = {},
): Promise<void> {
  try {
    const response = await requestFetch(deps)(SESSION_ENDPOINT, {
      method: "DELETE",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new BrowserIdentityError();
  } catch (error) {
    if (error instanceof BrowserIdentityError) throw error;
    throw new BrowserIdentityError();
  }
}

/**
 * How a closure ended. Every value means the server answered OK for an
 * authenticated deletion, so the member must not be shown an error or invited
 * to retry (see the deletion route):
 * - `deleted` only for the route's exact `{ deleted: true }`;
 * - `cleanup_pending` / `session_not_cleared` for those exact statuses;
 * - `unconfirmed` for any other OK body. No receipt is written for it, so the
 *   result page shows its non-committal copy instead of claiming an outcome.
 */
export type RewardsAccountClosure = "deleted" | "cleanup_pending" | "session_not_cleared" | "unconfirmed";

/** Complete account deletion with a freshly issued ID token. The token is sent
 * once to Accqui's same-origin server and is never stored in browser storage.
 * Resolves only for a closure the server confirmed; any refusal throws. */
export async function deleteIdentityPlatformRewardsAccount(
  idToken: string,
  deps: BrowserIdentityDependencies = {},
): Promise<RewardsAccountClosure> {
  const credential = verifiedIdToken(idToken);
  let response: Response;
  try {
    response = await requestFetch(deps)(ACCOUNT_DELETION_ENDPOINT, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: credential }),
    });
  } catch {
    throw new BrowserIdentityError();
  }
  if (!response.ok) throw new BrowserIdentityError();
  const payload = (await jsonOrNull(response)) as { status?: unknown; deleted?: unknown } | null;
  const deleted = payload?.deleted, status = payload?.status;
  if (deleted === true && status === undefined) return "deleted";
  if (deleted === undefined && (status === "cleanup_pending" || status === "session_not_cleared")) return status;
  return "unconfirmed";
}
