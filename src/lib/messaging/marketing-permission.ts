import "server-only";

import { z } from "zod";
import { GoogleAuth } from "google-auth-library";
import { MarketingBoundaryError, marketingEmail, marketingSurface, type MarketingEnvironment, type MarketingPermissionReader } from "./marketing-contract";

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const memberId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const inputSchema = z.object({
  entityType: z.literal("rewards_member"), entityId: memberId,
  recipient: z.string().max(254), documentSet: digest,
}).strict();
const responseSchema = z.object({
  contractVersion: z.literal(1), memberId, recipient: z.string().max(254),
  purpose: z.literal("promotional_email"), documentSet: digest, currentApprovedGrant: z.boolean(),
}).strict();
const MAX_RESPONSE_BYTES = 2_048;
const TIMEOUT_MS = 5_000;
type ServiceTransport = (target: string, init: RequestInit) => Promise<Response>;
const auth = new GoogleAuth(); // ADC only; no keys, impersonation or browser identity.

async function adcToken(audience: string): Promise<string> {
  const client = await auth.getIdTokenClient(audience);
  const authorization = (await client.getRequestHeaders()).get("authorization");
  if (!authorization?.startsWith("Bearer ")) throw new MarketingBoundaryError();
  return authorization.slice(7);
}

function exactOrigin(value: string | undefined): URL {
  if (!value) throw new MarketingBoundaryError();
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port || url.origin !== value || url.username || url.password
    || !/^[a-z][a-z0-9-]*-[a-z0-9]+\.(?:[a-z0-9-]+\.run\.app|a\.run\.app)$/.test(url.hostname)) throw new MarketingBoundaryError();
  return url;
}
function serviceHostname(url: URL): string {
  const parts = url.hostname.split("---");
  if (parts.length === 1) return url.hostname;
  if (parts.length !== 2 || !/^[a-z][a-z0-9-]{0,62}$/.test(parts[0])) throw new MarketingBoundaryError();
  return parts[1];
}

/** This dedicated call carries FULL Google service auth for backend verification,
 * independently of Cloud Run ingress's possibly signature-stripped header.
 * Same-service origin/audience policy mirrors the shared private transport;
 * that transport and its member-token isolation rule remain unchanged.
 * Its own deadline covers ADC, HTTP and full bounded body consumption, even
 * without a caller signal. Only a buffered response leaves this function. */
export function createMarketingPermissionServiceFetch(dependencies: {
  environment?: () => MarketingEnvironment;
  tokenProvider?: (audience: string) => Promise<string>;
  fetcher?: typeof fetch;
} = {}): ServiceTransport {
  return async (target, init) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      init.signal?.throwIfAborted();
      const budget = new Promise<never>((_resolve, reject) => {
        onAbort = () => { controller.abort(); reject(new MarketingBoundaryError()); };
        init.signal?.addEventListener("abort", onAbort, { once: true });
        timer = setTimeout(onAbort, TIMEOUT_MS);
      });
      return await Promise.race([budget, (async () => {
      const env = (dependencies.environment ?? (() => process.env))();
      if (marketingSurface(env) !== "rewards" || env.REWARDS_MARKETING_PERMISSION_ENABLED !== "true"
        || env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED !== "true") throw new MarketingBoundaryError();
      const audience = exactOrigin(env.REWARDS_PRIVATE_API_AUDIENCE);
      if (audience.hostname.includes("---") || env.REWARDS_MARKETING_PERMISSION_OIDC_AUDIENCE !== audience.origin) throw new MarketingBoundaryError();
      const configured = env.REWARDS_PRIVATE_API_ALLOWED_ORIGINS?.split(",").map((value) => value.trim());
      if (!configured?.length || configured.length > 10) throw new MarketingBoundaryError();
      const allowed = configured.map(exactOrigin);
      if (allowed.some((origin) => serviceHostname(origin) !== audience.hostname)) throw new MarketingBoundaryError();
      const base = exactOrigin(env.REWARDS_API_BASE_URL);
      const supportedPaths = ["/internal/marketing/recipient-permission", "/internal/marketing/contact", "/internal/marketing/return-reminder-source"];
      if (!allowed.some((origin) => origin.origin === base.origin)
        || !supportedPaths.some(path => target === `${base.origin}${path}`) || init.method !== "POST") throw new MarketingBoundaryError();
      const headers = new Headers(init.headers);
      if (headers.has("authorization") || headers.has("x-serverless-authorization") || headers.has("cookie")) throw new MarketingBoundaryError();
      controller.signal.throwIfAborted();
      const token = await (dependencies.tokenProvider ?? adcToken)(audience.origin);
      controller.signal.throwIfAborted();
      if (typeof token !== "string" || token.length > 16_384 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw new MarketingBoundaryError();
      // Trusted ADC supplies the token; these claims are binding checks, not
      // signature proof. The backend must verify signature and exact caller.
      const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
      if (claims.aud !== audience.origin || !Number.isSafeInteger(claims.exp) || claims.exp <= Date.now() / 1000
        || !["https://accounts.google.com", "accounts.google.com"].includes(claims.iss)) throw new MarketingBoundaryError();
      headers.set("Authorization", `Bearer ${token}`);
      headers.set("X-Serverless-Authorization", `Bearer ${token}`);
      const response = await (dependencies.fetcher ?? fetch)(target, {
        ...init, headers: Object.fromEntries(headers), credentials: "omit", redirect: "error", cache: "no-store", signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      if (response.status !== 200 || response.redirected
        || (response.url && response.url !== target)) throw new MarketingBoundaryError();
      const bytes = await boundedBytes(response, controller.signal);
      controller.signal.throwIfAborted();
      return new Response(bytes, { status: 200, headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
      })()]);
    } catch { throw new MarketingBoundaryError(); }
    finally {
      if (timer) clearTimeout(timer);
      if (onAbort) init.signal?.removeEventListener("abort", onAbort);
      controller.abort();
    }
  };
}

async function boundedBytes(response: Response, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) throw new MarketingBoundaryError();
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_RESPONSE_BYTES)) throw new MarketingBoundaryError();
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new MarketingBoundaryError();
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } finally {
    signal.removeEventListener("abort", cancel);
    // Never await an untrusted stream's cancellation while refusing a response.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await boundedBytes(response, signal)));
}

/** Server-only read capability; injected transport is for offline tests only.
 * No browser credential, cached permission, retry, registry or receipt write. */
export function createMarketingPermissionReader(dependencies: {
  environment?: () => MarketingEnvironment;
  transport?: ServiceTransport;
} = {}): MarketingPermissionReader {
  return async (input) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    try {
      const env = (dependencies.environment ?? (() => process.env))();
      if (marketingSurface(env) !== "rewards" || env.REWARDS_MARKETING_PERMISSION_ENABLED !== "true"
        || env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED !== "true") throw new MarketingBoundaryError();
      const parsed = inputSchema.parse(input);
      const recipient = marketingEmail(parsed.recipient);
      if (recipient !== parsed.recipient || parsed.documentSet !== digest.parse(env.REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256)) throw new MarketingBoundaryError();
      const origin = new URL(env.REWARDS_API_BASE_URL ?? "");
      if (origin.protocol !== "https:" || origin.port || origin.origin !== env.REWARDS_API_BASE_URL
        || origin.username || origin.password) throw new MarketingBoundaryError();
      const target = `${origin.origin}/internal/marketing/recipient-permission`;
      const body = JSON.stringify({ memberId: parsed.entityId, recipient, documentSet: parsed.documentSet });
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new MarketingBoundaryError()); }, TIMEOUT_MS);
      });
      return await Promise.race([
        (async () => {
          const response = await (dependencies.transport ?? createMarketingPermissionServiceFetch({ environment: () => env }))(target, {
            method: "POST", headers: { accept: "application/json", "content-type": "application/json", "cache-control": "private, no-store" },
            body, credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal,
          });
          controller.signal.throwIfAborted();
          if (response.status !== 200 || response.redirected || (response.url && response.url !== target)) throw new MarketingBoundaryError();
          const permission = responseSchema.parse(await boundedJson(response, controller.signal));
          controller.signal.throwIfAborted();
          if (permission.memberId !== parsed.entityId || permission.recipient !== recipient || permission.documentSet !== parsed.documentSet) throw new MarketingBoundaryError();
          return { memberId: permission.memberId, recipient: permission.recipient, purpose: permission.purpose,
            documentSet: permission.documentSet, currentApprovedGrant: permission.currentApprovedGrant };
        })(),
        timeout,
      ]);
    } catch {
      // Never retain SDK/body/input details, causes or PII in errors or logs.
      throw new MarketingBoundaryError();
    } finally {
      if (timer) clearTimeout(timer);
      controller.abort();
    }
  };
}

export const readMarketingPermission = createMarketingPermissionReader();
