import "server-only";
import { z } from "zod";
import { browserIdentityMode } from "@/lib/auth/browser-identity-mode";
import { rewardsApiBearerCredential, RewardsApiCredentialError } from "./api-credential";
import { rewardsApiFetch } from "./private-api-transport";
import { requireCaseActionOrigin } from "./evidence-cases-transport";

export type NativeWalletPlatform = "apple" | "google";
export class NativeWalletError extends Error {
  constructor(readonly code: "disabled" | "invalid" | "origin" | "authentication" | "unavailable") {
    super("The wallet service could not confirm this request."); this.name = "NativeWalletError";
  }
}
export function nativeWalletsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    return env.REWARDS_NATIVE_WALLETS_ENABLED === "true" && env.ACCQUI_PRODUCT_SURFACE === "rewards"
      && env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE === "rewards" && browserIdentityMode(env) === "identity-platform";
  } catch { return false; }
}
function checkedLinkOrigin(value: string | undefined): string {
  try {
    const url = new URL(value ?? "");
    if (url.protocol !== "https:" || url.origin !== value || url.username || url.password) throw new Error();
    return url.origin;
  } catch { throw new NativeWalletError("unavailable"); }
}
/** Configuration is not issuer approval. The API still checks provider readiness. */
export function nativeWalletLinksEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!nativeWalletsEnabled(env)) return false;
  try { checkedLinkOrigin(env.REWARDS_NATIVE_WALLET_LINK_ORIGIN); return true; } catch { return false; }
}
function apiOrigin(): string {
  try {
    const url = new URL(process.env.REWARDS_API_BASE_URL ?? "");
    const local = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url.origin;
  } catch { throw new NativeWalletError("unavailable"); }
}
const timestamp = z.string().max(64).refine((value) => Number.isFinite(Date.parse(value)));
const cardSchema = z.object({
  memberNumber: z.string().regex(/^[A-Za-z0-9-]{6,64}$/),
  displayName: z.string().min(1).max(100).refine((value) => !/[\u0000-\u001f\u007f]/.test(value)),
  availablePoints: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  status: z.enum(["active", "suspended"]), updatedAt: timestamp,
}).strict();
const linkSchema = z.object({ platform: z.enum(["apple", "google"]), url: z.string().min(1).max(4096), expiresAt: timestamp }).strict();
export type NativeWalletCard = z.infer<typeof cardSchema>;
export type NativeWalletLink = z.infer<typeof linkSchema>;
type Dependencies = { enabled: () => boolean; credential: () => Promise<string>; origin: () => string;
  linkOrigin: () => string | undefined; actionOrigin: () => Promise<void>; fetch: typeof rewardsApiFetch; now?: () => number; signal?: () => AbortSignal };

async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) throw new NativeWalletError("unavailable");
  const reader = response.body.getReader(); let onAbort: (() => void) | undefined;
  try {
    signal.throwIfAborted();
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new NativeWalletError("unavailable")); signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) {
      const part = await Promise.race([reader.read(), aborted]); if (part.done) break;
      size += part.value.byteLength; if (size > 16_384) throw new Error(); chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    try { void reader.cancel().catch(() => {}); } catch { /* Do not await hostile cancellation. */ }
    throw new NativeWalletError("unavailable");
  } finally { if (onAbort) signal.removeEventListener("abort", onAbort); try { reader.releaseLock(); } catch { /* Sanitised boundary. */ } }
}

/** Mock-only dependency seam. Deployed exports use fresh GCP member credentials
 * and the existing private API/IAM boundary; no automatic retries or issuance. */
export function createNativeWalletTransport(deps: Dependencies) {
  const enabled = () => { if (!deps.enabled()) throw new NativeWalletError("disabled"); };
  async function request(platform?: NativeWalletPlatform) {
    enabled(); const origin = deps.origin();
    let token: string;
    try { token = await deps.credential(); }
    catch (error) { throw new NativeWalletError(error instanceof RewardsApiCredentialError && error.reason === "unauthenticated" ? "authentication" : "unavailable"); }
    enabled(); const signal = deps.signal?.() ?? AbortSignal.timeout(10_000);
    let response: Response;
    try {
      response = await deps.fetch(`${origin}/v1/wallet-card${platform ? "/add-link" : ""}`, {
        method: platform ? "POST" : "GET", cache: "no-store", redirect: "error", signal,
        headers: { authorization: `Bearer ${token}`, accept: "application/json", "cache-control": "private, no-store", ...(platform ? { "content-type": "application/json" } : {}) },
        ...(platform ? { body: JSON.stringify({ platform }) } : {}),
      });
      if (response.redirected || (response.url && new URL(response.url).origin !== origin)) throw new Error();
    } catch { throw new NativeWalletError("unavailable"); }
    if (response.status === 401 || response.status === 403) throw new NativeWalletError("authentication");
    if (response.status !== 200) throw new NativeWalletError("unavailable");
    return boundedJson(response, signal);
  }
  return {
    async getCard(): Promise<NativeWalletCard> {
      const result = cardSchema.safeParse(await request());
      if (!result.success) throw new NativeWalletError("unavailable"); return result.data;
    },
    async createAddLink(platform: NativeWalletPlatform): Promise<NativeWalletLink> {
      enabled(); if (platform !== "apple" && platform !== "google") throw new NativeWalletError("invalid");
      try { await deps.actionOrigin(); } catch { throw new NativeWalletError("origin"); }
      const origin = checkedLinkOrigin(deps.linkOrigin());
      const result = linkSchema.safeParse(await request(platform));
      try {
        if (!result.success) throw new Error();
        const link = result.data, url = new URL(link.url), now = deps.now?.() ?? Date.now(), expiry = Date.parse(link.expiresAt);
        if (link.platform !== platform || url.protocol !== "https:" || url.origin !== origin || url.username || url.password || url.hash
          || !Number.isFinite(now) || expiry <= now || expiry > now + 300_000) throw new Error();
        return { platform, url: url.href, expiresAt: new Date(expiry).toISOString() };
      } catch { throw new NativeWalletError("unavailable"); }
    },
  };
}
export const nativeWalletTransport = createNativeWalletTransport({ enabled: nativeWalletsEnabled, credential: rewardsApiBearerCredential,
  origin: apiOrigin, linkOrigin: () => process.env.REWARDS_NATIVE_WALLET_LINK_ORIGIN, actionOrigin: requireCaseActionOrigin, fetch: rewardsApiFetch });
