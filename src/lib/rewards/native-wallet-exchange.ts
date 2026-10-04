import "server-only";
import { nativeWalletLinksEnabled } from "./native-wallet-transport";
import { rewardsApiBearerCredential, RewardsApiCredentialError } from "./api-credential";
import { rewardsApiFetch } from "./private-api-transport";
import { platformWritesFrozen } from "@/lib/platform/write-freeze";

type Parameters = { platform: string; passId: string; token: string };
type Dependencies = {
  enabled: () => boolean; linkOrigin: () => string | undefined; apiOrigin: () => string | undefined;
  credential: () => Promise<string>; fetch: typeof rewardsApiFetch; signal?: () => AbortSignal;
};
const headers = {
  "cache-control": "private, no-store, max-age=0", "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow, noarchive",
};
const refusal = (status = 503) => Response.json({ code: "wallet_pass_unavailable" }, { status, headers });
function origin(value: string | undefined) {
  const url = new URL(value ?? "");
  if (url.protocol !== "https:" || url.origin !== value || url.username || url.password) throw new Error();
  return url.origin;
}
async function deadline<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted(); let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new Error("wallet_pass_unavailable"));
      signal.addEventListener("abort", onAbort, { once: true }); if (signal.aborted) onAbort();
    })]);
  } finally { if (onAbort) signal.removeEventListener("abort", onAbort); }
}
async function bytes(response: Response, maximum: number, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.body) throw new Error();
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const part = await deadline(reader.read(), signal); if (part.done) break;
      size += part.value.byteLength; if (size > maximum) throw new Error(); chunks.push(part.value);
    }
    const result = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
    return result;
  } catch {
    try { void reader.cancel().catch(() => {}); } catch { /* Never await hostile cancellation. */ }
    throw new Error("wallet_pass_unavailable");
  } finally { try { reader.releaseLock(); } catch { /* Sanitised boundary. */ } }
}
/** Same-origin, explicit browser navigation only. This exchanges a member-bound
 * single-use link, not a public download capability or a wallet installation proof.
 * No automatic retry: a lost response may already have consumed the link. */
export function createNativeWalletExchange(deps: Dependencies) {
  return async (request: Request, params: Parameters): Promise<Response> => {
    try {
      if (!deps.enabled()) return refusal();
      if (request.method !== "GET") return refusal(405);
      const url = new URL(request.url), expected = origin(deps.linkOrigin());
      const site = request.headers.get("sec-fetch-site"), mode = request.headers.get("sec-fetch-mode");
      if (url.origin !== expected || url.search || url.hash || url.username || url.password
        || (site !== "same-origin" && site !== "none") || mode !== "navigate"
        || request.headers.has("purpose") || request.headers.has("sec-purpose")
        || request.headers.has("next-router-prefetch")) return refusal(400);
      if (!["apple", "google"].includes(params.platform) || !/^[A-Za-z0-9_-]{16,80}$/.test(params.passId)
        || !/^[A-Za-z0-9_-]{43}$/.test(params.token)) return refusal(400);
      const path = `/v1/wallet-card/exchange/${params.platform}/${params.passId}/${params.token}`;
      if (url.pathname !== path) return refusal(400);
      const api = origin(deps.apiOrigin()), signal = deps.signal?.() ?? AbortSignal.timeout(10_000);
      const credential = await deadline(deps.credential(), signal);
      if (!deps.enabled()) return refusal();
      const downstream = await deadline(deps.fetch(`${api}${path}`, {
        method: "GET", cache: "no-store", redirect: "error", signal,
        headers: { authorization: `Bearer ${credential}`, accept: params.platform === "apple"
          ? "application/vnd.apple.pkpass" : "application/json", "cache-control": "private, no-store" },
      }), signal);
      if (downstream.redirected || (downstream.url && new URL(downstream.url).origin !== api)) throw new Error();
      if ([401, 403].includes(downstream.status)) return refusal(401);
      if (downstream.status !== 200) return refusal();
      if (params.platform === "apple") {
        if (!/^application\/vnd\.apple\.pkpass(?:\s*;|$)/i.test(downstream.headers.get("content-type") ?? "")) throw new Error();
        const pass = await bytes(downstream, 2_097_152, signal);
        if (pass.length < 4 || pass[0] !== 0x50 || pass[1] !== 0x4b || pass[2] !== 3 || pass[3] !== 4) throw new Error();
        return new Response(pass, { headers: { ...headers, "content-type": "application/vnd.apple.pkpass",
          "content-disposition": 'attachment; filename="accqui-rewards.pkpass"' } });
      }
      if (!/^application\/json(?:\s*;|$)/i.test(downstream.headers.get("content-type") ?? "")) throw new Error();
      const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await bytes(downstream, 32_768, signal)));
      if (!body || Object.keys(body).sort().join(",") !== "platform,saveUrl" || body.platform !== "google"
        || typeof body.saveUrl !== "string" || body.saveUrl.length > 30_000
        || !/^https:\/\/pay\.google\.com\/gp\/v\/save\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(body.saveUrl)) throw new Error();
      return new Response(null, { status: 303, headers: { ...headers, location: body.saveUrl } });
    } catch (error) {
      return refusal(error instanceof RewardsApiCredentialError && error.reason === "unauthenticated" ? 401 : 503);
    }
  };
}
export const nativeWalletExchange = createNativeWalletExchange({
  enabled: () => !platformWritesFrozen() && process.env.REWARDS_NATIVE_WALLET_EXCHANGE_ENABLED === "true" && nativeWalletLinksEnabled(),
  linkOrigin: () => process.env.REWARDS_NATIVE_WALLET_LINK_ORIGIN,
  apiOrigin: () => process.env.REWARDS_API_BASE_URL,
  credential: rewardsApiBearerCredential, fetch: rewardsApiFetch,
});
