import "server-only";

import { browserIdentityBootstrap } from "@/lib/auth/browser-identity-config";

const IDENTITY_TOOLKIT_ORIGIN = "https://identitytoolkit.googleapis.com";

export type IdentityPlatformRegistrationResult =
  | { state: "verification_sent" }
  | { state: "rate_limited" }
  | { state: "unavailable" };

export interface IdentityPlatformRegistrationDeps {
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

function errorCode(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const error = (value as { error?: unknown }).error;
  if (!error || typeof error !== "object") return "";
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" ? message : "";
}

async function json(response: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

/**
 * Create a user inside the product's exact Identity Platform tenant and ask
 * Google to send its one-use verification email. Existing-email outcomes are
 * deliberately indistinguishable from success.
 */
export async function registerIdentityPlatformAccount(
  input: {
    email: string;
    password: string;
    displayName: string;
    continueUrl: string;
  },
  deps: IdentityPlatformRegistrationDeps = {},
): Promise<IdentityPlatformRegistrationResult> {
  const config = browserIdentityBootstrap(deps.env).identityPlatform;
  if (!config) return { state: "unavailable" };
  const request = deps.fetch ?? fetch;
  const endpoint = (operation: string) =>
    `${IDENTITY_TOOLKIT_ORIGIN}/v1/accounts:${operation}?key=${encodeURIComponent(config.apiKey)}`;

  let created: Response;
  try {
    created = await request(endpoint("signUp"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: input.email,
        password: input.password,
        displayName: input.displayName,
        tenantId: config.tenantId,
        returnSecureToken: true,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    return { state: "unavailable" };
  }

  const createdBody = await json(created);
  if (!created.ok) {
    const code = errorCode(createdBody);
    if (code.includes("EMAIL_EXISTS")) return { state: "verification_sent" };
    if (created.status === 429 || code.includes("TOO_MANY_ATTEMPTS")) {
      return { state: "rate_limited" };
    }
    return { state: "unavailable" };
  }
  const idToken = createdBody.idToken;
  if (typeof idToken !== "string" || idToken.length < 20) {
    return { state: "unavailable" };
  }

  let verification: Response;
  try {
    verification = await request(endpoint("sendOobCode"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestType: "VERIFY_EMAIL",
        idToken,
        continueUrl: input.continueUrl,
        tenantId: config.tenantId,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    verification = new Response(null, { status: 503 });
  }
  if (verification.ok) return { state: "verification_sent" };

  // Avoid leaving a newly created account unable to receive its required
  // verification message. This token can delete only the account just made.
  await request(endpoint("delete"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken, tenantId: config.tenantId }),
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined);

  const code = errorCode(await json(verification));
  return verification.status === 429 || code.includes("TOO_MANY_ATTEMPTS")
    ? { state: "rate_limited" }
    : { state: "unavailable" };
}
