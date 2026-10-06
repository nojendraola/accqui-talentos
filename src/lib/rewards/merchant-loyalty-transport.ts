import "server-only";
import { headers } from "next/headers";
import { z } from "zod";
import { rewardsApiFetch } from "./private-api-transport";
import { rewardsApiBearerCredential, RewardsApiCredentialError } from "./api-credential";
import { getOwnPartnerAccess } from "./partner-access";
import {
  isMerchantLoyaltyEnabled, memberLoyaltySchema, partnerLoyaltySchema, loyaltyEntitlementSchema, loyaltyOfferOptionsSchema,
  loyaltyRedeemInputSchema, loyaltySaveInputSchema, merchantPolicyViewSchema,
  loyaltySourceInputSchema, loyaltySourceReceiptSchema, loyaltySourcesSchema,
  type LoyaltyFailure, type LoyaltyRedeemInput, type LoyaltySaveInput, type LoyaltySourceInput,
} from "./merchant-loyalty-contract";

export class MerchantLoyaltyError extends Error {
  constructor(readonly code: LoyaltyFailure) { super("Loyalty service state could not be confirmed."); this.name = "MerchantLoyaltyError"; }
}
function enabled() {
  if (!isMerchantLoyaltyEnabled()) throw new MerchantLoyaltyError("disabled");
}
function apiOrigin() {
  try {
    const url = new URL(process.env.REWARDS_API_BASE_URL ?? "");
    const local = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !local) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url.origin;
  } catch { throw new MerchantLoyaltyError("unavailable"); }
}

// In addition to Next's built-in Server Action check, reject missing provenance.
export async function assertMerchantLoyaltyActionOrigin() {
  enabled();
  const incoming = await headers();
  const origin = incoming.get("origin"), host = incoming.get("x-forwarded-host")?.split(",")[0]?.trim() || incoming.get("host");
  const site = incoming.get("sec-fetch-site"), protocol = incoming.get("x-forwarded-proto")?.split(",")[0]?.trim();
  try {
    const url = new URL(origin ?? "");
    if (!host || !["https:", "http:"].includes(url.protocol) || url.origin !== origin || url.host !== host
      || (site && site !== "same-origin") || (protocol && url.protocol !== `${protocol}:`)) throw new Error();
  } catch { throw new MerchantLoyaltyError("origin"); }
}

async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) {
    await response.body?.cancel(); throw new MerchantLoyaltyError("unavailable");
  }
  const reader = response.body.getReader();
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  let bytes = 0, text = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 1_048_576) throw new Error();
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    await reader.cancel().catch(() => undefined); throw new MerchantLoyaltyError("unavailable");
  } finally { signal.removeEventListener("abort", abort); reader.releaseLock(); }
}

async function request<T>(path: string, schema: z.ZodType<T>, method: "GET" | "POST" | "PUT" = "GET", body?: object): Promise<T> {
  enabled();
  try {
    const credential = await rewardsApiBearerCredential();
    enabled();
    const signal = AbortSignal.timeout(10_000);
    const response = await rewardsApiFetch(`${apiOrigin()}${path}`, {
      method, headers: { authorization: `Bearer ${credential}`, accept: "application/json", "cache-control": "private, no-store",
        ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store", redirect: "error", signal,
    });
    if (response.redirected || (response.status >= 300 && response.status < 400)) throw new MerchantLoyaltyError("unavailable");
    if (!response.ok) {
      await response.body?.cancel();
      const failures: Record<number, LoyaltyFailure> = { 400: "invalid", 401: "authentication", 403: "forbidden", 404: "not_found", 409: "conflict", 410: "conflict", 422: "invalid", 429: "rate_limited" };
      throw new MerchantLoyaltyError(failures[response.status] ?? "unavailable");
    }
    if (response.status !== 200) { await response.body?.cancel(); throw new MerchantLoyaltyError("unavailable"); }
    const result = schema.safeParse(await boundedJson(response, signal));
    if (!result.success) throw new MerchantLoyaltyError("unavailable");
    return result.data;
  } catch (error) {
    if (error instanceof MerchantLoyaltyError) throw error;
    throw new MerchantLoyaltyError(error instanceof RewardsApiCredentialError && error.reason === "unauthenticated" ? "authentication" : "unavailable");
  }
}

export async function getMemberLoyaltyPrograms() { return request("/v1/loyalty/programs", memberLoyaltySchema); }

export async function redeemMerchantLoyaltyReward(input: LoyaltyRedeemInput) {
  enabled();
  const parsed = loyaltyRedeemInputSchema.safeParse(input);
  if (!parsed.success) throw new MerchantLoyaltyError("invalid");
  await assertMerchantLoyaltyActionOrigin();
  // A fresh API projection is an additional gate, never client state or a ledger heuristic.
  const current = await getMemberLoyaltyPrograms();
  if (!current.rentVerified) throw new MerchantLoyaltyError("rent_unverified");
  const { programId, version, entitlementId } = parsed.data;
  const progress = current.items.find(p => p.programId === programId && p.version === version);
  const entitlement = progress?.entitlements.find(e => e.id === entitlementId);
  if (!entitlement) throw new MerchantLoyaltyError("forbidden");
  // Already-issued replay is permitted by the API; new issuance must be unexpired.
  if (entitlement.status === "entitled" && Date.parse(entitlement.expiresAt) <= Date.now()) throw new MerchantLoyaltyError("conflict");
  const result = await request(`/v1/loyalty/programs/${programId}/redeem`, z.strictObject({ item: loyaltyEntitlementSchema }), "POST", { entitlementId, version });
  if (result.item.id !== entitlementId || result.item.status !== "issued" || !result.item.redemptionId
    || result.item.cycle !== entitlement.cycle || result.item.earnedAt !== entitlement.earnedAt || result.item.expiresAt !== entitlement.expiresAt
    || (entitlement.redemptionId !== null && result.item.redemptionId !== entitlement.redemptionId)) throw new MerchantLoyaltyError("unavailable");
  return result.item;
}

export async function requireMerchantLoyaltyPartner(partnerId: string, write = false) {
  enabled();
  if (!z.uuid().safeParse(partnerId).success) throw new MerchantLoyaltyError("invalid");
  const access = await getOwnPartnerAccess();
  enabled();
  if (access.state !== "ready") throw new MerchantLoyaltyError(access.state === "unauthenticated" ? "authentication" : access.state);
  if (!access.assignments.some(a => a.partner_id === partnerId && a.status === "active"
    && (!write || ["owner", "manager"].includes(a.role)))) throw new MerchantLoyaltyError("forbidden");
  return access;
}
export async function getPartnerLoyaltyPrograms(partnerId: string) {
  await requireMerchantLoyaltyPartner(partnerId);
  const result = await request(`/v1/web/partners/${partnerId}/loyalty`, partnerLoyaltySchema);
  if (result.items.some(p => p.program.partnerId !== partnerId)) throw new MerchantLoyaltyError("unavailable");
  return result;
}
export async function getPartnerLoyaltyOfferOptions(partnerId: string) {
  await requireMerchantLoyaltyPartner(partnerId);
  return request(`/v1/web/partners/${partnerId}/loyalty/offer-options`, loyaltyOfferOptionsSchema);
}
export async function getPartnerLoyaltySources(partnerId: string) {
  await requireMerchantLoyaltyPartner(partnerId);
  return request(`/v1/web/partners/${partnerId}/loyalty/sources`, loyaltySourcesSchema);
}
export async function recordPartnerLoyaltySource(input: LoyaltySourceInput) {
  enabled();
  const parsed = loyaltySourceInputSchema.safeParse(input);
  if (!parsed.success) throw new MerchantLoyaltyError("invalid");
  await assertMerchantLoyaltyActionOrigin();
  const { partnerId, sourceEventId, state } = parsed.data;
  await requireMerchantLoyaltyPartner(partnerId, true);
  const current = (await getPartnerLoyaltySources(partnerId)).items.find(item => item.sourceEventId === sourceEventId);
  if (!current) throw new MerchantLoyaltyError("not_found");
  if (["refunded", "revoked"].includes(current.state) && current.state !== state) throw new MerchantLoyaltyError("conflict");
  const result = await request(`/v1/web/partners/${partnerId}/loyalty/sources/${sourceEventId}`,
    z.strictObject({ item: loyaltySourceReceiptSchema }), "POST", { state });
  if (result.item.sourceEventId !== sourceEventId || result.item.state !== state
    || result.item.revision !== current.revision + (current.state === state ? 0 : 1)) throw new MerchantLoyaltyError("unavailable");
  return result.item;
}
export async function savePartnerLoyaltyProgram(input: LoyaltySaveInput) {
  enabled();
  const parsed = loyaltySaveInputSchema.safeParse(input);
  if (!parsed.success) throw new MerchantLoyaltyError("invalid");
  await assertMerchantLoyaltyActionOrigin();
  await requireMerchantLoyaltyPartner(parsed.data.program.partnerId, true);
  const result = await request(`/v1/web/partners/${parsed.data.program.partnerId}/loyalty`, z.strictObject({ item: merchantPolicyViewSchema }), "PUT", parsed.data);
  if (JSON.stringify(result.item.program) !== JSON.stringify(parsed.data.program) || !result.item.merchantReview
    || result.item.merchantReview.validUntil !== parsed.data.reviewValidUntil) throw new MerchantLoyaltyError("unavailable");
  return result.item;
}
