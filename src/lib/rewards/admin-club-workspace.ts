import "server-only";

import { z } from "zod";
import { readWorkspace, type WorkspaceResult } from "./admin-workspace";
import { clubSpendBandSchema } from "./renter-club-contract";

export const CLUB_ADMIN_FLAG = "REWARDS_CLUB_ADMIN_ENABLED";
export const CLUB_ADMIN_PATH = "/v1/web/admin/ops/workspace/club";
export const CLUB_ADMIN_STATUSES = ["activated", "honoured"] as const;
export const CLUB_ADMIN_SPEND_LABELS = {
  under_10: "Under £10", "10_24": "£10–£24.99", "25_49": "£25–£49.99",
  "50_99": "£50–£99.99", "100_plus": "£100 or more",
} as const;
export function isClubAdminEnabled(env: Readonly<Record<string, string | undefined>> = process.env) {
  return env[CLUB_ADMIN_FLAG] === "true";
}

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i).transform((value) => value.toLowerCase());
const timestamp = z.iso.datetime({ precision: 3 });
const count = z.string().regex(/^(0|[1-9]\d{0,29})$/);
const cursor = z.string().regex(/^[A-Za-z0-9_-]+$/).max(512);
const period = { periodStart: timestamp, periodEnd: timestamp };
function validPeriod(value: { periodStart: string; periodEnd: string }) {
  return Date.parse(value.periodEnd) - Date.parse(value.periodStart) === 30 * 86_400_000;
}

export const adminClubActivitySchema = z.object({
  id: uuid, memberId: uuid, partnerId: uuid, offerId: uuid,
  status: z.enum(CLUB_ADMIN_STATUSES), activatedAt: timestamp, liveUntil: timestamp,
  honouredAt: timestamp.nullable(), spendBand: clubSpendBandSchema.nullable(), spendReportedAt: timestamp.nullable(),
}).refine((row) => Date.parse(row.liveUntil) > Date.parse(row.activatedAt)
  && (row.status === "honoured" ? row.honouredAt !== null
    && Date.parse(row.honouredAt) >= Date.parse(row.activatedAt)
    && Date.parse(row.honouredAt) < Date.parse(row.liveUntil) : row.honouredAt === null)
  && (row.spendBand === null ? row.spendReportedAt === null : row.spendReportedAt !== null
    && Date.parse(row.spendReportedAt) >= Date.parse(row.activatedAt)));
export const adminClubPageSchema = z.object({
  ...period, items: z.array(adminClubActivitySchema).max(100), nextCursor: cursor.optional(),
}).refine((page) => validPeriod(page) && (!page.nextCursor || page.items.length > 0)
  && page.items.every((row) => Date.parse(row.activatedAt) >= Date.parse(page.periodStart)
    && Date.parse(row.activatedAt) < Date.parse(page.periodEnd)
    && (row.honouredAt === null || Date.parse(row.honouredAt) < Date.parse(page.periodEnd))
    && (row.spendReportedAt === null || Date.parse(row.spendReportedAt) < Date.parse(page.periodEnd))));
export const adminClubSummarySchema = z.object({
  ...period, activationCount: count, honouredCount: count, uniqueMembers: count, repeatMembers: count, declaredSpendCount: count,
  spendBands: z.object({ under_10: count, "10_24": count, "25_49": count, "50_99": count, "100_plus": count }),
}).refine((summary) => validPeriod(summary)
  && BigInt(summary.honouredCount) <= BigInt(summary.activationCount)
  && BigInt(summary.uniqueMembers) <= BigInt(summary.activationCount)
  && BigInt(summary.repeatMembers) <= BigInt(summary.uniqueMembers)
  && BigInt(summary.repeatMembers) * BigInt(2) <= BigInt(summary.honouredCount)
  && BigInt(summary.declaredSpendCount) <= BigInt(summary.activationCount)
  && Object.values(summary.spendBands).reduce((total, band) => total + BigInt(band), BigInt(0)) === BigInt(summary.declaredSpendCount));

export type AdminClubActivity = z.infer<typeof adminClubActivitySchema>;
export type AdminClubPage = z.infer<typeof adminClubPageSchema>;
export type AdminClubSummary = z.infer<typeof adminClubSummarySchema>;
const filtersSchema = z.strictObject({
  status: z.enum(CLUB_ADMIN_STATUSES).optional(), memberId: uuid.optional(), partnerId: uuid.optional(), offerId: uuid.optional(),
  periodEnd: timestamp.optional(),
});
const querySchema = filtersSchema.extend({ limit: z.string().regex(/^[1-9]\d{0,2}$/).refine((value) => Number(value) <= 100).optional(), cursor: cursor.optional() });
export type AdminClubQuery = z.infer<typeof querySchema>;
export type AdminClubFilters = z.infer<typeof filtersSchema>;

/** Blank form fields are omitted; unknown/repeated/PII filters fail closed. */
export function adminClubQuery(input: Record<string, unknown>): AdminClubQuery | null {
  const allowed = ["status", "memberId", "partnerId", "offerId", "periodEnd", "limit", "cursor"];
  if (Object.keys(input).some((key) => !allowed.includes(key))) return null;
  const parsed = querySchema.safeParse(Object.fromEntries(Object.entries(input).filter(([, value]) => value !== "" && value !== undefined)));
  return parsed.success ? parsed.data : null;
}
export function adminClubFilters(query: AdminClubQuery): AdminClubFilters {
  return filtersSchema.parse({ status: query.status, memberId: query.memberId, partnerId: query.partnerId,
    offerId: query.offerId, periodEnd: query.periodEnd });
}
function parameters(query: AdminClubQuery | AdminClubFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, value);
  return params;
}

/** Independent exact-true read flag; existing reader verifies the Super Admin
 * session and obtains the server bearer. No browser fetch, mutation or fallback.
 */
export async function listAdminClubActivity(input: AdminClubQuery = {}, fetcher?: typeof fetch): Promise<WorkspaceResult<AdminClubPage>> {
  if (!isClubAdminEnabled()) return { state: "disabled" };
  const query = querySchema.safeParse(input);
  if (!query.success) return { state: "unavailable" };
  const result = await readWorkspace(`${CLUB_ADMIN_PATH}?${parameters({ limit: "25", ...query.data })}`, adminClubPageSchema, fetcher);
  if (result.state === "ready" && (result.data.items.length > Number(query.data.limit ?? "25")
    || (query.data.periodEnd !== undefined && result.data.periodEnd !== query.data.periodEnd)
    || result.data.items.some((row) => (query.data.status !== undefined && row.status !== query.data.status)
      || (query.data.memberId !== undefined && row.memberId !== query.data.memberId)
      || (query.data.partnerId !== undefined && row.partnerId !== query.data.partnerId)
      || (query.data.offerId !== undefined && row.offerId !== query.data.offerId)))) return { state: "unavailable" };
  return result;
}
export async function getAdminClubSummary(input: AdminClubFilters = {}, fetcher?: typeof fetch): Promise<WorkspaceResult<AdminClubSummary>> {
  if (!isClubAdminEnabled()) return { state: "disabled" };
  const query = filtersSchema.safeParse(input);
  if (!query.success) return { state: "unavailable" };
  const params = parameters(query.data);
  const result = await readWorkspace(`${CLUB_ADMIN_PATH}/summary${params.size ? `?${params}` : ""}`, adminClubSummarySchema, fetcher);
  return result.state === "ready" && query.data.periodEnd !== undefined && result.data.periodEnd !== query.data.periodEnd
    ? { state: "unavailable" } : result;
}

export async function getAdminClubWorkspace(query: AdminClubQuery, fetcher?: typeof fetch) {
  const activity = await listAdminClubActivity(query, fetcher);
  const summary = activity.state === "ready"
    ? await getAdminClubSummary({ ...adminClubFilters(query), periodEnd: activity.data.periodEnd }, fetcher)
    : activity;
  return { activity, summary };
}
