import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";

import { headers } from "next/headers";
import { z } from "zod";
import { RewardsApiCredentialError, rewardsApiBearerCredential } from "./api-credential";
import {
  clubActivateInputSchema, clubOfferSchema, clubRedemptionSchema, clubRedemptionsSchema,
  clubSpendInputSchema, clubStatusSchema, clubUuidSchema, isRenterClubEnabled,
  type ClubOffer, type ClubRedemption, type ClubSpendBand, type ClubStatus,
} from "./renter-club-contract";

export type RenterClubFailure = "disabled" | "invalid" | "origin" | "authentication" | "rent_unverified" | "forbidden" | "not_found" | "conflict" | "rate_limited" | "unavailable";
export class RenterClubError extends Error {
  constructor(readonly code: RenterClubFailure) {
    // Never include the downstream response, credential or validation payload.
    super("Local offers could not be confirmed.");
    this.name = "RenterClubError";
  }
}

function enabled() {
  if (!isRenterClubEnabled()) throw new RenterClubError("disabled");
}

/** Additional fail-closed check alongside Next's built-in Server Action check. */
export async function assertRenterClubActionOrigin(): Promise<void> {
  enabled();
  const incoming = await headers();
  const origin = incoming.get("origin");
  const host = incoming.get("x-forwarded-host")?.split(",")[0]?.trim() || incoming.get("host");
  const site = incoming.get("sec-fetch-site");
  if (!origin || !host || (site && site !== "same-origin")) throw new RenterClubError("origin");
  try {
    const url = new URL(origin);
    if (!["https:", "http:"].includes(url.protocol) || url.origin !== origin || url.host !== host) throw new Error();
    const protocol = incoming.get("x-forwarded-proto")?.split(",")[0]?.trim();
    if (protocol && url.protocol !== `${protocol}:`) throw new Error();
  } catch { throw new RenterClubError("origin"); }
}

function apiOrigin(): string {
  try {
    // Configuration only; never accept a URL, path or tenant from the browser.
    const url = new URL(process.env.REWARDS_API_BASE_URL ?? "");
    const localHttp = process.env.NODE_ENV !== "production" && url.protocol === "http:"
      && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !localHttp) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url.origin;
  } catch { throw new RenterClubError("unavailable"); }
}

function httpFailure(status: number): RenterClubError {
  if (status === 401) return new RenterClubError("authentication");
  if (status === 403) return new RenterClubError("forbidden");
  if (status === 404) return new RenterClubError("not_found");
  if (status === 409 || status === 410) return new RenterClubError("conflict");
  if (status === 429) return new RenterClubError("rate_limited");
  if (status === 400 || status === 422) return new RenterClubError("invalid");
  return new RenterClubError("unavailable");
}

async function request(path: string, body?: object, idempotencyKey?: string): Promise<Response> {
  enabled();
  const origin = apiOrigin();
  let credential: string;
  try { credential = await rewardsApiBearerCredential(); }
  catch (error) {
    throw new RenterClubError(error instanceof RewardsApiCredentialError && error.reason === "unauthenticated" ? "authentication" : "unavailable");
  }
  let response: Response;
  try {
    response = await rewardsApiFetch(`${origin}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${credential}`, accept: "application/json", "cache-control": "private, no-store",
        ...(body ? { "content-type": "application/json" } : {}),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
    });
  } catch { throw new RenterClubError("unavailable"); }
  if (!response.ok) throw httpFailure(response.status);
  return response;
}

async function parse<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  try { return schema.parse(await response.json()); }
  catch { throw new RenterClubError("unavailable"); }
}

function uuid(value: string) {
  enabled();
  if (!clubUuidSchema.safeParse(value).success) throw new RenterClubError("invalid");
}

export async function getRenterClubStatus(): Promise<ClubStatus> {
  return parse(await request("/v1/club/status"), clubStatusSchema);
}

export async function getRenterClubOffer(offerId: string): Promise<ClubOffer> {
  uuid(offerId);
  const offer = await parse(await request(`/v1/club/offers/${offerId}`), clubOfferSchema);
  if (offer.offerId !== offerId) throw new RenterClubError("unavailable");
  return offer;
}

export async function getClubRedemptions(): Promise<ClubRedemption[]> {
  return (await parse(await request("/v1/club/redemptions"), clubRedemptionsSchema)).items;
}

export async function getClubRedemption(id: string): Promise<ClubRedemption> {
  uuid(id);
  const redemption = await parse(await request(`/v1/club/redemptions/${id}`), clubRedemptionSchema);
  if (redemption.id !== id) throw new RenterClubError("unavailable");
  return redemption;
}

export async function activateClubOffer(input: z.infer<typeof clubActivateInputSchema>): Promise<ClubRedemption> {
  enabled();
  const parsed = clubActivateInputSchema.safeParse(input);
  if (!parsed.success) throw new RenterClubError("invalid");
  await assertRenterClubActionOrigin();
  // History, points balance and a browser checkbox are NOT rent authority.
  if (!(await getRenterClubStatus()).rentVerified) throw new RenterClubError("rent_unverified");
  const { offerId, quoteToken, idempotencyKey } = parsed.data;
  // The API must re-check verified rent, the quote and limits atomically here.
  const redemption = await parse(await request("/v1/club/redemptions", { offerId, quoteToken }, idempotencyKey), clubRedemptionSchema);
  if (redemption.offerId !== offerId) throw new RenterClubError("unavailable");
  return redemption;
}

export async function saveClubSpend(id: string, spendBand: ClubSpendBand): Promise<ClubRedemption> {
  enabled();
  const parsed = clubSpendInputSchema.safeParse({ redemptionId: id, spendBand });
  if (!parsed.success) throw new RenterClubError("invalid");
  await assertRenterClubActionOrigin();
  // API scopes this record to the authenticated member. No memberId is sent.
  await request(`/v1/club/redemptions/${id}/spend`, { spendBand });
  // POST's response shape is unspecified: confirm the persisted state via GET.
  const redemption = await getClubRedemption(id);
  if (redemption.spendBand !== spendBand) throw new RenterClubError("unavailable");
  return redemption;
}
