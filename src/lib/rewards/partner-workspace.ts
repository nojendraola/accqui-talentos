import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";

import { z } from "zod";
import { rewardsApiBearerCredential } from "./api-credential";
import { partnerOpeningHourSchema } from "./partner-opening-hours";

const location = z.object({
  id: z.uuid(), name: z.string(), address: z.string(), postcode: z.string(),
  status: z.enum(["active", "inactive"]), latitude: z.number().optional(), longitude: z.number().optional(),
  openingHours: z.array(partnerOpeningHourSchema), visible: z.boolean(), primary: z.boolean(),
});
const offer = z.object({
  id: z.uuid(), title: z.string(), description: z.string(),
  type: z.enum(["discount", "cashback", "gift", "points_bonus"]),
  discountPercent: z.number().int().optional(), pointsBonus: z.number().int().optional(),
  cashbackPence: z.number().int().optional(), terms: z.string(), maxRedemptions: z.number().int().optional(),
  status: z.enum(["draft", "active", "paused", "expired"]), validFrom: z.string(), validTo: z.string(),
  pointsCost: z.number().int().optional(), redemptionLimitPerMember: z.number().int(), voucherValidityMinutes: z.number().int(),
  // Present once Accqui has recorded who funds the offer. Publishing is refused
  // by the Rewards database without it; the business sees why.
  fundingAttestationId: z.string().optional(),
});
const workspace = z.object({
  id: z.uuid(), name: z.string(), legalName: z.string(), category: z.string(), status: z.string(),
  description: z.string(), tags: z.array(z.string()), brandTint: z.string(), published: z.boolean(),
  version: z.number().int(), locationCount: z.number().int(), visibleLocationCount: z.number().int(),
  activeOfferCount: z.number().int(), ready: z.boolean(), readinessIssues: z.array(z.string()),
  locations: z.array(location), offers: z.array(offer), journeys: z.array(z.unknown()),
});

export type PartnerWorkspace = z.infer<typeof workspace>;
export type PartnerCommand = {
  type: "profile.update" | "offer.create" | "offer.update" | "offer.publish" | "offer.pause" | "location.update";
  resourceId?: string;
  payload?: Record<string, unknown>;
};

export class PartnerWorkspaceError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

const redemptionReceipt = z.object({
  id: z.uuid(), offerId: z.uuid(), offerTitle: z.string(), locationId: z.uuid(),
  pointsCost: z.number().int().positive(), memberRef: z.string(), redeemedAt: z.string(), status: z.literal("redeemed"),
});
export type PartnerRedemptionReceipt = z.infer<typeof redemptionReceipt>;

export function isPartnerRedemptionEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.REWARDS_REDEMPTIONS_ENABLED === "true";
}

function origin(): string {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) throw new PartnerWorkspaceError("Partner workspace is not configured", 503);
  const url = new URL(raw);
  if ((process.env.NODE_ENV === "production" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) {
    throw new PartnerWorkspaceError("Partner workspace configuration is invalid", 503);
  }
  return url.origin;
}

async function token(): Promise<string> {
  try {
    return await rewardsApiBearerCredential();
  } catch {
    throw new PartnerWorkspaceError("Sign in again to continue", 401);
  }
}

export async function getPartnerWorkspace(partnerId: string): Promise<PartnerWorkspace> {
  if (!z.uuid().safeParse(partnerId).success) throw new PartnerWorkspaceError("Business access is invalid", 403);
  const response = await rewardsApiFetch(`${origin()}/v1/web/partners/${partnerId}/workspace`, {
    headers: { authorization: `Bearer ${await token()}`, accept: "application/json" },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new PartnerWorkspaceError("Business workspace is unavailable", response.status);
  const parsed = workspace.safeParse(await response.json());
  if (!parsed.success || parsed.data.id !== partnerId) throw new PartnerWorkspaceError("Business workspace response is invalid", 502);
  return parsed.data;
}

export async function submitPartnerCommand(partnerId: string, command: PartnerCommand, idempotencyKey: string): Promise<void> {
  if (!z.uuid().safeParse(partnerId).success) throw new PartnerWorkspaceError("Business access is invalid", 403);
  // The key is minted when the form renders, so a double-click or a retry of
  // the same form replays the first result instead of creating a second offer.
  if (!z.uuid().safeParse(idempotencyKey).success) throw new PartnerWorkspaceError("Refresh the page and try again", 400);
  const response = await rewardsApiFetch(`${origin()}/v1/web/partners/${partnerId}/commands`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${await token()}`,
      "content-type": "application/json", accept: "application/json", "idempotency-key": idempotencyKey,
    },
    body: JSON.stringify(command), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new PartnerWorkspaceError("We couldn’t save that change", response.status);
  const result = z.object({ status: z.enum(["authorised", "denied", "pending_server_authorisation"]) }).safeParse(await response.json());
  if (!result.success || result.data.status === "pending_server_authorisation") throw new PartnerWorkspaceError("The save outcome is unconfirmed", 502);
  if (result.data.status === "denied") throw new PartnerWorkspaceError("This change was not authorised", 403);
}

export async function validatePartnerRedemption(input: {
  partnerId: string;
  locationId: string;
  code: string;
  idempotencyKey: string;
}): Promise<PartnerRedemptionReceipt> {
  if (!isPartnerRedemptionEnabled()) throw new PartnerWorkspaceError("Partner redemption is disabled", 503);
  const parsed = z.object({
    partnerId: z.uuid(), locationId: z.uuid(), code: z.string().trim().min(8).max(64), idempotencyKey: z.uuid(),
  }).parse(input);
  const response = await rewardsApiFetch(`${origin()}/v1/web/partners/${parsed.partnerId}/redemptions/validate`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${await token()}`,
      "content-type": "application/json", accept: "application/json", "idempotency-key": parsed.idempotencyKey,
    },
    body: JSON.stringify({ code: parsed.code, locationId: parsed.locationId }),
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new PartnerWorkspaceError("The reward code could not be validated", response.status);
  const receipt = redemptionReceipt.safeParse(await response.json());
  if (!receipt.success || receipt.data.locationId !== parsed.locationId) throw new PartnerWorkspaceError("Reward validation outcome is unconfirmed", 502);
  return receipt.data;
}

export async function getPartnerRedemptions(partnerId: string): Promise<PartnerRedemptionReceipt[]> {
  if (!isPartnerRedemptionEnabled()) return [];
  if (!z.uuid().safeParse(partnerId).success) throw new PartnerWorkspaceError("Business access is invalid", 403);
  const response = await rewardsApiFetch(`${origin()}/v1/web/partners/${partnerId}/redemptions`, {
    headers: { authorization: `Bearer ${await token()}`, accept: "application/json" },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new PartnerWorkspaceError("Redemption history is unavailable", response.status);
  return z.object({ items: z.array(redemptionReceipt) }).parse(await response.json()).items;
}

const analyticsDay = z.object({
  day: z.string(), profileViews: z.number().int().min(0), offerViews: z.number().int().min(0),
  reservations: z.number().int().min(0), redemptions: z.number().int().min(0),
});
const analytics = z.object({
  partnerId: z.uuid(), days: z.number().int().min(1).max(90), from: z.string(), to: z.string(),
  profileViews: z.number().int().min(0), offerViews: z.number().int().min(0),
  reservations: z.number().int().min(0), redemptions: z.number().int().min(0),
  daily: z.array(analyticsDay).max(90),
});
export type PartnerAnalytics = z.infer<typeof analytics>;

export async function getPartnerAnalytics(partnerId: string, days = 30): Promise<PartnerAnalytics> {
  if (!z.uuid().safeParse(partnerId).success) throw new PartnerWorkspaceError("Business access is invalid", 403);
  const response = await rewardsApiFetch(`${origin()}/v1/web/partners/${partnerId}/analytics?days=${Math.min(90, Math.max(1, Math.trunc(days)))}`, {
    headers: { authorization: `Bearer ${await token()}`, accept: "application/json" },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new PartnerWorkspaceError("Analytics are unavailable", response.status);
  const parsed = analytics.parse(await response.json());
  if (parsed.partnerId !== partnerId) throw new PartnerWorkspaceError("Analytics response is invalid", 502);
  return parsed;
}
