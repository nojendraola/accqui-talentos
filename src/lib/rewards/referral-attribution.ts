import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { z } from "zod";
import { rewardsApiBearerCredential, RewardsApiCredentialError } from "@/lib/rewards/api-credential";
import {
  isReferralAttributionEnabled,
  referralClaimBodySchema,
  referralClaimInputSchema,
  referralClaimResultSchema,
  referralSummarySchema,
  type ReferralClaimInput,
  type ReferralClaimResult,
  type ReferralSummary,
} from "@/lib/rewards/referral-attribution-contract";

type Failure = "disabled" | "invalid_input" | "unauthenticated" | "refused" | "rate_limited" | "unavailable";
export class ReferralAttributionError extends Error {
  constructor(readonly reason: Failure) {
    // Never retain response bodies, credentials, codes or transport errors.
    super("Referral attribution request could not be completed.");
    this.name = "ReferralAttributionError";
  }
}

function apiOrigin(): string {
  try {
    const url = new URL(process.env.REWARDS_API_BASE_URL ?? "");
    const localHttp = process.env.NODE_ENV !== "production" && url.protocol === "http:"
      && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !localHttp) || url.username || url.password
      || url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url.origin;
  } catch {
    throw new ReferralAttributionError("unavailable");
  }
}

async function boundedJson(response: Response): Promise<unknown> {
  const maxBytes = 4096;
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) {
    await response.body?.cancel();
    throw new ReferralAttributionError("unavailable");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) throw new Error();
      body += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode()) as unknown;
  } catch {
    await reader.cancel().catch(() => undefined);
    throw new ReferralAttributionError("unavailable");
  } finally {
    reader.releaseLock();
  }
}

async function request<T>(path: "/v1/referrals/me" | "/v1/referrals/claim", schema: z.ZodType<T>, input?: ReferralClaimInput): Promise<T> {
  if (!isReferralAttributionEnabled(process.env.REWARDS_REFERRAL_ATTRIBUTION_ENABLED)) {
    throw new ReferralAttributionError("disabled");
  }
  try {
    // No legacy/browser identity or preview fallback; verify GCP revocation on
    // every request, including a directly invoked Server Action.
    const credential = await rewardsApiBearerCredential();
    const response = await rewardsApiFetch(`${apiOrigin()}${path}`, {
      method: input ? "POST" : "GET",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        authorization: `Bearer ${credential}`,
        accept: "application/json",
        "Cache-Control": "private, no-store",
        ...(input ? { "content-type": "application/json", "idempotency-key": input.idempotencyKey } : {}),
      },
      ...(input ? { body: JSON.stringify(referralClaimBodySchema.parse({ code: input.code })) } : {}),
    });
    if (!response.ok) {
      // Error bodies can contain PII or internal details: do not parse them.
      await response.body?.cancel();
      if (response.status === 401) throw new ReferralAttributionError("unauthenticated");
      if (response.status === 429) throw new ReferralAttributionError("rate_limited");
      if ([400, 403, 404, 409, 422].includes(response.status)) throw new ReferralAttributionError("refused");
      throw new ReferralAttributionError("unavailable");
    }
    const parsed = schema.safeParse(await boundedJson(response));
    if (!parsed.success) throw new ReferralAttributionError("unavailable");
    return parsed.data;
  } catch (error) {
    if (error instanceof ReferralAttributionError) throw error;
    if (error instanceof RewardsApiCredentialError && error.reason === "unauthenticated") {
      throw new ReferralAttributionError("unauthenticated");
    }
    throw new ReferralAttributionError("unavailable");
  }
}

export async function getReferralAttributionSummary(): Promise<ReferralSummary> {
  return request("/v1/referrals/me", referralSummarySchema);
}

export async function claimReferralAttribution(input: ReferralClaimInput): Promise<ReferralClaimResult> {
  const parsed = referralClaimInputSchema.safeParse(input);
  if (!parsed.success) throw new ReferralAttributionError("invalid_input");
  return request("/v1/referrals/claim", referralClaimResultSchema, parsed.data);
}
