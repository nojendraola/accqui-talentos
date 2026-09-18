"use client";

import type { IdentityPlatformBrowserPublicConfig } from "@/lib/auth/browser-identity-types";

const IDENTITY_TOOLKIT_ORIGIN = "https://identitytoolkit.googleapis.com";
const SESSION_ENDPOINT = "/api/auth/identity-platform/session";
const MAX_TOKEN_LENGTH = 16_384;

export class BrowserIdentityError extends Error {
  constructor() {
    super("Unable to sign in.");
    this.name = "BrowserIdentityError";
  }
}

interface IdentityToolkitResponse {
  idToken?: unknown;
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
