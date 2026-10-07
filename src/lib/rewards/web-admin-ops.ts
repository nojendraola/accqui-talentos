import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { z } from "zod";
import { partnerOpeningHourSchema } from "@/lib/rewards/partner-opening-hours";

// Server-side client for the Rewards API web administration bridge. The API
// independently re-checks the Supabase super_admin profile AND an active Cloud
// SQL staff membership on every call; nothing here is authority on its own.

export const WEB_ADMIN_COMMANDS = [
  "catalogue.profile.update",
  "catalogue.location.create",
  "catalogue.location.update",
  "catalogue.offer.create",
  "catalogue.offer.update",
  "catalogue.partner.publish",
  "catalogue.partner.hide",
  "partner.suspend",
  "partner.reinstate",
  "campaign.approve",
  "campaign.pause",
] as const;
export type WebAdminCommand = (typeof WEB_ADMIN_COMMANDS)[number];
export const COMMANDS_REQUIRING_REASON: ReadonlySet<WebAdminCommand> = new Set(["catalogue.partner.hide", "partner.suspend", "partner.reinstate"]);

const business = z.object({
  id: z.uuid(),
  name: z.string(),
  category: z.string(),
  status: z.enum(["active", "suspended", "closed"]),
  published: z.boolean(),
  publishedAt: z.string().optional(),
  locationCount: z.number().int().min(0),
  visibleLocationCount: z.number().int().min(0),
  activeOfferCount: z.number().int().min(0),
  ready: z.boolean(),
  readinessIssues: z.array(z.string()).max(20),
  description: z.string().optional().default(""),
  tags: z.array(z.string()).max(20).optional().default([]),
  brandTint: z.string().optional().default("#10182b"),
  version: z.number().int().min(0).optional().default(0),
  activeJourneyCount: z.number().int().min(0).optional().default(0),
});
export type AdminBusiness = z.infer<typeof business>;

const location = z.object({
  id: z.uuid(), name: z.string(), address: z.string(), postcode: z.string(),
  status: z.string(), latitude: z.number().optional(), longitude: z.number().optional(),
  openingHours: z.array(partnerOpeningHourSchema), visible: z.boolean(), primary: z.boolean(),
});

const offer = z.object({
  id: z.uuid(), title: z.string(), description: z.string(),
  type: z.enum(["discount", "cashback", "gift", "points_bonus"]),
  discountPercent: z.number().int().min(1).max(100).optional(),
  pointsBonus: z.number().int().min(1).optional(), cashbackPence: z.number().int().min(1).optional(),
  terms: z.string(), maxRedemptions: z.number().int().min(1).optional(),
  status: z.enum(["draft", "active", "paused", "expired"]),
  validFrom: z.string(), validTo: z.string(), pointsCost: z.number().int().min(1).optional(),
  redemptionLimitPerMember: z.number().int().min(1).max(100),
  voucherValidityMinutes: z.number().int().min(2).max(60),
  fundingAttestationId: z.uuid().optional(), benefitSummary: z.string().optional(),
  benefitValuePence: z.number().int().min(1).optional(),
  benefitValueKind: z.enum(["fixed", "up_to"]).optional(), restrictionsSummary: z.string().optional(),
});

const journey = z.object({
  id: z.uuid(), name: z.string(), status: z.string(), fundingStatus: z.string(),
  visitsRequired: z.number().int().min(1), rewardPoints: z.number().int().min(0),
  pointsPerVisit: z.number().int().min(0), windowDays: z.number().int().min(1),
});

const businessDetail = business.extend({
  legalName: z.string(), locations: z.array(location).max(100), offers: z.array(offer).max(100),
  journeys: z.array(journey).max(100),
});
export type AdminBusinessDetail = z.infer<typeof businessDetail>;

const auditEntry = z.object({
  id: z.string(),
  actorType: z.string(),
  actorRole: z.string().nullable().optional(),
  action: z.string(),
  resource: z.string().nullable().optional(),
  resourceId: z.string().nullable().optional(),
  outcome: z.string(),
  reason: z.string().optional(),
  timestamp: z.string(),
});
export type AdminAuditEntry = z.infer<typeof auditEntry>;

const rentEarningRule = z.object({
  version: z.number().int().min(1),
  pointsPerPound: z.number().int().min(1).max(10),
  monthlyMaxPoints: z.number().int().min(100).max(3_000),
  effectiveAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type RentEarningRule = z.infer<typeof rentEarningRule>;

const outcome = z.discriminatedUnion("status", [
  z.object({ status: z.literal("authorised"), auditId: z.string(), resourceId: z.string() }),
  z.object({ status: z.literal("pending_server_authorisation"), auditId: z.string(), requestId: z.string(), serverContract: z.string(), resourceId: z.string() }),
  z.object({ status: z.literal("denied"), kind: z.enum(["permission", "validation", "scope"]), message: z.string() }),
]);

export type WebAdminResult<T> =
  | { state: "ok"; data: T }
  | { state: "forbidden" | "disabled" | "unavailable" };

function endpoint(path: string): URL | null {
  const base = process.env.REWARDS_API_BASE_URL?.trim();
  if (!base) return null;
  try {
    const url = new URL(path, base);
    if ((process.env.NODE_ENV === "production" && url.protocol !== "https:") || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

async function call<T>(path: string, token: string, schema: z.ZodType<T>, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<WebAdminResult<T>> {
  const url = endpoint(path);
  if (!url) return { state: "unavailable" };
  try {
    const response = await rewardsApiFetch(url, {
      ...init,
      headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(init.headers ?? {}) },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }, fetcher);
    if (response.status === 401 || response.status === 403) return { state: "forbidden" };
    if (response.status === 503) {
      const failure = z.object({ code: z.string() }).safeParse(await response.json());
      return { state: failure.success && failure.data.code === "web_operations_unavailable" ? "disabled" : "unavailable" };
    }
    if (!response.ok) return { state: "unavailable" };
    const parsed = schema.safeParse(await response.json());
    return parsed.success ? { state: "ok", data: parsed.data } : { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}

export function listAdminBusinesses(token: string, fetcher?: typeof fetch) {
  return call("/v1/web/admin/ops/local-catalogue/partners?limit=100", token, z.object({ items: z.array(business).max(100) }).transform((v) => v.items), {}, fetcher);
}

export function getAdminBusiness(token: string, partnerId: string, fetcher?: typeof fetch) {
  return call(`/v1/web/admin/ops/local-catalogue/partners/${encodeURIComponent(partnerId)}`, token, businessDetail, {}, fetcher);
}

export function listAdminAudit(token: string, fetcher?: typeof fetch) {
  return call("/v1/web/admin/ops/audit?limit=50", token, z.object({ items: z.array(auditEntry).max(100) }).transform((v) => v.items), {}, fetcher);
}

export function getCurrentRentEarningRule(token: string, fetcher?: typeof fetch) {
  return call("/v1/web/admin/ops/rent-earning-rules/current", token, rentEarningRule, {}, fetcher);
}

export function createRentEarningRule(
  token: string,
  input: { pointsPerPound: number; monthlyMaxPoints: number; reason: string },
  idempotencyKey: string,
  fetcher?: typeof fetch,
) {
  return call("/v1/web/admin/ops/rent-earning-rules", token, rentEarningRule, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify(input),
  }, fetcher);
}

export function runAdminCommand(
  token: string,
  input: { type: WebAdminCommand; resourceId: string; reason?: string; payload?: Record<string, unknown> },
  idempotencyKey: string,
  fetcher?: typeof fetch,
) {
  return call("/v1/web/admin/ops/commands", token, outcome, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify({
      type: input.type,
      resourceId: input.resourceId,
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.payload ? { payload: input.payload } : {}),
    }),
  }, fetcher);
}
