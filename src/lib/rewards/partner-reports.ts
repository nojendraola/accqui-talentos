import "server-only";
import { z } from "zod";
import { getOwnPartnerAccess } from "./partner-access";
import { getPartnerAnalytics, getPartnerWorkspace } from "./partner-workspace";
import { clubPartnerSummarySchema, getClubPartnerSummary } from "./renter-club-partner";
import { isRenterClubEnabled } from "./renter-club-contract";

export const PARTNER_REPORT_PATH = "/partners/portal/reports/performance";
export const PARTNER_REPORT_DOWNLOAD_PATH = `${PARTNER_REPORT_PATH}/download`;
const DAY = 86_400_000;
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const day = z.iso.date();
const totals = { profileViews: count, offerViews: count, reservations: count, redemptions: count };
const analyticsSchema = z.object({
  partnerId: z.uuid(), days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  from: day, to: day, ...totals,
  daily: z.array(z.object({ day, ...totals })).max(90),
}).superRefine((value, ctx) => {
  if (Date.parse(value.to) - Date.parse(value.from) !== (value.days - 1) * DAY
    || value.daily.length > value.days
    || new Set(value.daily.map(row => row.day)).size !== value.daily.length
    || value.daily.some(row => row.day < value.from || row.day > value.to)) {
    ctx.addIssue({ code: "custom", message: "Analytics period is invalid" });
  }
});
const clubSchema = clubPartnerSummarySchema.refine(value => {
  const duration = Date.parse(value.periodEnd) - Date.parse(value.periodStart);
  // Same rolling-period/count coherence already enforced by the Club admin projection.
  return duration === 30 * DAY
    && value.honouredCount <= value.activationCount && value.uniqueMembers <= value.activationCount
    && value.repeatMembers <= value.uniqueMembers && BigInt(value.repeatMembers) * BigInt(2) <= BigInt(value.honouredCount)
    && value.declaredSpendCount <= value.activationCount
    && Object.values(value.spendBands).reduce((sum, band) => sum + BigInt(band), BigInt(0)) === BigInt(value.declaredSpendCount);
}, "Club period is invalid");
const reportSchema = z.object({
  partnerId: z.uuid(), businessName: z.string().trim().min(1).max(200),
  retrievedAt: z.iso.datetime(), club: clubSchema, analytics: analyticsSchema,
});
export type PartnerPerformanceSnapshot = z.infer<typeof reportSchema>;
export type PartnerReportFailure = { state: "disabled" | "unauthenticated" | "forbidden" | "unavailable" | "invalid" };
export type PartnerReportResult = PartnerReportFailure | {
  state: "ready"; report: PartnerPerformanceSnapshot;
  businesses: { partnerId: string; label: string }[]; hasMoreBusinesses: boolean;
};

export function isPartnerReportsEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.REWARDS_PARTNER_REPORTS_ENABLED === "true";
}

export function parsePartnerReportDays(value: unknown): 7 | 30 | 90 | null {
  if (value === undefined) return 30;
  if (value === "7") return 7;
  if (value === "30") return 30;
  if (value === "90") return 90;
  return null;
}

function failure(error: unknown): PartnerReportFailure {
  const status = error && typeof error === "object" && "status" in error ? error.status : undefined;
  if (status === 401) return { state: "unauthenticated" };
  if (status === 403 || status === 404) return { state: "forbidden" };
  if (status === 503) return { state: "disabled" };
  return { state: "unavailable" };
}

/** Each call reauthorizes. No client snapshot, recent-record list or cached access is used. */
export async function getPartnerPerformanceReport(input: { partner?: unknown; days?: unknown } = {}): Promise<PartnerReportResult> {
  if (!isPartnerReportsEnabled() || !isRenterClubEnabled()) return { state: "disabled" };
  const days = parsePartnerReportDays(input.days);
  if (days === null || (input.partner !== undefined && !z.uuid().safeParse(input.partner).success)) return { state: "invalid" };
  try {
    const access = await getOwnPartnerAccess();
    if (access.state !== "ready") return { state: access.state };
    const active = [...new Set(access.assignments.filter(row => row.status === "active").map(row => row.partner_id))];
    // An explicit foreign/revoked business is denied, never replaced with the first assignment.
    const partnerId = input.partner === undefined ? active[0] : input.partner as string;
    if (!partnerId || !active.includes(partnerId)) return { state: "forbidden" };
    const business = await getPartnerWorkspace(partnerId);
    if (business.id !== partnerId || business.status !== "active") return { state: "forbidden" };
    const [club, analytics] = await Promise.all([getClubPartnerSummary(partnerId), getPartnerAnalytics(partnerId, days)]);
    const report = reportSchema.parse({
      partnerId, businessName: business.name, retrievedAt: new Date().toISOString(), club, analytics,
    });
    if (report.analytics.partnerId !== partnerId || report.analytics.days !== days) return { state: "unavailable" };
    report.analytics.daily.sort((a, b) => a.day.localeCompare(b.day));
    return {
      state: "ready", report,
      businesses: active.map((id, index) => ({ partnerId: id, label: id === partnerId ? report.businessName : `Business ${index + 1}` })),
      hasMoreBusinesses: access.hasMore,
    };
  } catch (error) { return failure(error); }
}

/** Quote every field, flatten controls, and neutralize spreadsheet formulas after whitespace. */
export function partnerReportCsvCell(value: string | number): string {
  const clean = Array.from(String(value)).map(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char).join("");
  const formulaStart = clean.replace(/\p{Cf}/gu, "").trimStart().normalize("NFKC");
  const safe = /^[=+@-]/.test(formulaStart) ? `'${clean}` : clean;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function partnerPerformanceCsv(snapshot: PartnerPerformanceSnapshot): string {
  // Defense in depth for callers: fixed aggregate projection and bounded periods/rows/cells.
  const report = reportSchema.parse(snapshot);
  if (report.analytics.partnerId !== report.partnerId) throw new Error("Report business mismatch");
  const { club, analytics } = report;
  const rows: (string | number)[][] = [["business", "source", "metric", "value", "period_start", "period_end", "period_basis", "provenance", "retrieved_at"]];
  const add = (source: string, metric: string, value: number, start: string, end: string, basis: string, provenance: string) => {
    rows.push([report.businessName, source, metric, value, start, end, basis, provenance, report.retrievedAt]);
  };
  const clubRow = (metric: string, value: number, provenance: string) => add("Club summary", metric, value, club.periodStart, club.periodEnd, "Rolling source interval", provenance);
  clubRow("Customer activations", club.activationCount, "Recorded activation; not purchase verification");
  clubRow("Business-confirmed benefits", club.honouredCount, "Benefit reported honoured by business; not payment verification");
  clubRow("Unique members", club.uniqueMembers, "Members with recorded activations");
  clubRow("Repeat members", club.repeatMembers, "Members with repeat honoured benefits; not first-time customer classification");
  clubRow("Optional spending reports", club.declaredSpendCount, "Customer-declared; not verified sales");
  const bands = { under_10: "Under GBP 10", "10_24": "GBP 10-24.99", "25_49": "GBP 25-49.99", "50_99": "GBP 50-99.99", "100_plus": "GBP 100 or more" } as const;
  for (const band of Object.keys(bands) as (keyof typeof bands)[]) clubRow(bands[band], club.spendBands[band], "Optional customer-declared spend band; not verified revenue or savings");
  const labels = { profileViews: "Profile views", offerViews: "Offer views", reservations: "Voucher reservations", redemptions: "Voucher redemptions" } as const;
  for (const metric of Object.keys(labels) as (keyof typeof labels)[]) {
    add("Discovery analytics", labels[metric], analytics[metric], analytics.from, analytics.to, "Inclusive UTC calendar dates", "Existing aggregate analytics; separate from Club activations");
    for (const row of analytics.daily) add("Discovery daily", labels[metric], row[metric], row.day, row.day, "UTC calendar date", "Source-returned day; absent days are not imputed");
  }
  const csv = rows.map(row => row.map(partnerReportCsvCell).join(",")).join("\r\n") + "\r\n";
  if (new TextEncoder().encode(csv).byteLength > 256_000) throw new Error("Report exceeds export limit");
  return csv;
}
