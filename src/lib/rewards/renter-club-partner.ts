import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { z } from "zod";
import { rewardsApiBearerCredential } from "./api-credential";
import { clubRedemptionSchema, isRenterClubEnabled, type ClubRedemption } from "./renter-club-contract";

export class ClubPartnerError extends Error {
  constructor(readonly status: number) { super("Local offer activity could not be confirmed."); }
}

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const clubPartnerSummarySchema = z.strictObject({
  periodStart: z.iso.datetime({ offset: true }), periodEnd: z.iso.datetime({ offset: true }),
  activationCount: count, honouredCount: count, uniqueMembers: count,
  repeatMembers: count, declaredSpendCount: count,
  spendBands: z.strictObject({ under_10: count, "10_24": count, "25_49": count, "50_99": count, "100_plus": count }),
});

async function request(partnerId: string, path: string, key?: string): Promise<unknown> {
  if (!isRenterClubEnabled()) throw new ClubPartnerError(503);
  if (!z.uuid().safeParse(partnerId).success || (key !== undefined && !z.uuid().safeParse(key).success)) throw new ClubPartnerError(400);
  const url = new URL(process.env.REWARDS_API_BASE_URL ?? "");
  if (!["https:", "http:"].includes(url.protocol) || (process.env.NODE_ENV === "production" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) throw new ClubPartnerError(503);
  const token = await rewardsApiBearerCredential();
  const response = await rewardsApiFetch(`${url.origin}/v1/web/partners/${partnerId}/club${path}`, {
    method: key ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(key ? { "content-type": "application/json", "idempotency-key": key } : {}) },
    ...(key ? { body: "{}" } : {}), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new ClubPartnerError(response.status);
  return response.json();
}

export async function getClubPartnerActivity(partnerId: string): Promise<ClubRedemption[]> {
  const parsed = z.object({ items: z.array(clubRedemptionSchema).max(100) }).parse(await request(partnerId, "/redemptions"));
  if (parsed.items.some((row) => row.partnerId !== partnerId)) throw new ClubPartnerError(502);
  return parsed.items;
}

export async function confirmClubBenefit(partnerId: string, redemptionId: string, key: string): Promise<ClubRedemption> {
  if (!z.uuid().safeParse(redemptionId).success) throw new ClubPartnerError(400);
  const result = clubRedemptionSchema.parse(await request(partnerId, `/redemptions/${redemptionId}/confirm`, key));
  if (result.id !== redemptionId || result.partnerId !== partnerId || result.status !== "honoured") throw new ClubPartnerError(502);
  return result;
}

export async function getClubPartnerSummary(partnerId: string) {
  return clubPartnerSummarySchema.parse(await request(partnerId, "/summary"));
}
