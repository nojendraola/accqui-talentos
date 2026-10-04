import "server-only";

import { GoogleAuth } from "google-auth-library";

type Environment = Readonly<Record<string, string | undefined>>;
type TokenProvider = (audience: string) => Promise<string>;
type Dependencies = {
  environment?: () => Environment;
  tokenProvider?: TokenProvider;
  fetcher?: typeof fetch;
};

export class RewardsPrivateTransportError extends Error {
  constructor() {
    // No target, credential, SDK error, response body or cause crosses here.
    super("Rewards service transport is unavailable.");
    this.name = "RewardsPrivateTransportError";
  }
}

const IAM_TIMEOUT_MS = 5_000;
const auth = new GoogleAuth(); // ADC only; no keys, credential JSON or impersonation.

async function adcToken(audience: string): Promise<string> {
  const client = await auth.getIdTokenClient(audience);
  // Use only the IAM credential. client.request/fetch would overwrite the
  // independent, revocation-checked member Authorization header.
  const value = (await client.getRequestHeaders()).get("authorization");
  if (!value?.startsWith("Bearer ")) throw new RewardsPrivateTransportError();
  return value.slice(7);
}

function exactOrigin(value: string | undefined): URL {
  if (!value) throw new RewardsPrivateTransportError();
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port || url.origin !== value || url.username || url.password
    || !/^[a-z][a-z0-9-]*-[a-z0-9]+\.(?:[a-z0-9-]+\.run\.app|a\.run\.app)$/.test(url.hostname)) {
    throw new RewardsPrivateTransportError();
  }
  return url;
}

function serviceHostname(url: URL): string {
  const parts = url.hostname.split("---");
  if (parts.length === 1) return url.hostname;
  if (parts.length !== 2 || !/^[a-z][a-z0-9-]{0,62}$/.test(parts[0])) throw new RewardsPrivateTransportError();
  return parts[1];
}

function privateAudience(env: Environment, target: URL): string {
  const audience = exactOrigin(env.REWARDS_PRIVATE_API_AUDIENCE);
  if (audience.hostname.includes("---")) throw new RewardsPrivateTransportError();
  const configured = env.REWARDS_PRIVATE_API_ALLOWED_ORIGINS?.split(",").map((value) => value.trim());
  if (!configured?.length || configured.length > 10) throw new RewardsPrivateTransportError();
  const allowed = configured.map(exactOrigin);
  if (allowed.some((origin) => serviceHostname(origin) !== audience.hostname)) throw new RewardsPrivateTransportError();
  const base = new URL(env.REWARDS_API_BASE_URL ?? "");
  if (base.username || base.password || base.port || base.pathname !== "/" || base.search || base.hash
    || !allowed.some((origin) => origin.origin === base.origin)
    || !allowed.some((origin) => origin.origin === target.origin)
    || target.username || target.password || target.hash) throw new RewardsPrivateTransportError();
  return audience.origin;
}

function checkedToken(value: string, audience: string): string {
  if (typeof value !== "string" || value.length > 16_384 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) {
    throw new RewardsPrivateTransportError();
  }
  // The SDK/ADC is the trusted token source; this is a binding/sanity check,
  // not a substitute for Google's signature verification at Cloud Run ingress.
  const claims = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8"));
  if (claims.aud !== audience || !Number.isSafeInteger(claims.exp) || claims.exp <= Date.now() / 1000
    || !["https://accounts.google.com", "accounts.google.com"].includes(claims.iss)) throw new RewardsPrivateTransportError();
  return value;
}

async function boundedToken(provider: TokenProvider, audience: string, signal?: AbortSignal | null): Promise<string> {
  signal?.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      provider(audience),
      new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(new RewardsPrivateTransportError());
        signal?.addEventListener("abort", onAbort, { once: true });
        timer = setTimeout(onAbort, IAM_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  }
}

/** Dependency injection is for unit tests; the runtime export always uses ADC. */
export function createRewardsApiFetch(dependencies: Dependencies = {}) {
  return async (input: string | URL, init: RequestInit = {}, fetcher?: typeof fetch): Promise<Response> => {
    try {
      const env = (dependencies.environment ?? (() => process.env))();
      const transport = fetcher ?? dependencies.fetcher ?? fetch;
      if (env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED !== "true") {
        // Keep existing public/dev requests and their headers intact. Even off,
        // never follow a redirect with a member credential or document body.
        return await transport(input, { ...init, redirect: "error" });
      }
      const target = new URL(input.toString());
      const audience = privateAudience(env, target);
      const headers = new Headers(init.headers);
      // Caller input may never supply or smuggle the infrastructure credential.
      if (headers.has("x-serverless-authorization")) throw new RewardsPrivateTransportError();
      const token = checkedToken(await boundedToken(dependencies.tokenProvider ?? adcToken, audience, init.signal), audience);
      if (headers.get("authorization") === `Bearer ${token}`) throw new RewardsPrivateTransportError();
      init.signal?.throwIfAborted();
      headers.set("X-Serverless-Authorization", `Bearer ${token}`);
      // Dispatch the validated snapshot, never the caller's mutable URL after
      // awaiting ADC (which could otherwise change destination mid-request).
      const response = await transport(target.href, { ...init, headers: Object.fromEntries(headers), redirect: "error", cache: "no-store" });
      if (response.redirected || (response.status >= 300 && response.status < 400)
        || (response.url && new URL(response.url).origin !== target.origin)) throw new RewardsPrivateTransportError();
      return response;
    } catch {
      throw new RewardsPrivateTransportError();
    }
  };
}

export const rewardsApiFetch = createRewardsApiFetch();
