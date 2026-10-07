// Synthetic HTTP/session doubles. No live identity, database or hosted acceptance.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const mocks = vi.hoisted(() => ({ credential: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
import { getPartnerPerformanceReport, isPartnerReportsEnabled, partnerPerformanceCsv, partnerReportCsvCell } from "@/lib/rewards/partner-reports";
import { POST, GET, HEAD } from "@/app/partners/portal/reports/performance/download/route";
import Page from "@/app/partners/portal/reports/performance/page";

const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const otherId = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const assignmentId = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const fetchMock = vi.fn();
let access: Record<string, unknown>;
let workspace: Record<string, unknown>;
let club: Record<string, unknown>;
let analytics: Record<string, unknown>;
const privateFields = { memberId: "SYNTHETIC_PRIVATE_MEMBER", memberName: "SYNTHETIC_PRIVATE_NAME", rentEvidence: "gs://synthetic-private/document.pdf" };
const request = (body = `partner=${partnerId}&days=30`, headers: Record<string, string> = {}) => new Request("https://web.example.test/partners/portal/reports/performance/download", {
  method: "POST", headers: { origin: "https://web.example.test", "sec-fetch-site": "same-origin", "content-type": "application/x-www-form-urlencoded", ...headers }, body,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", "true"); vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", "false");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubGlobal("fetch", fetchMock);
  mocks.credential.mockResolvedValue("synthetic-credential");
  mocks.redirect.mockImplementation((path: string) => { throw new Error(`REDIRECT:${path}`); });
  access = { assignments: [{ id: assignmentId, partner_id: partnerId, role: "readonly", status: "active" }], hasMore: false };
  workspace = { id: partnerId, name: "Synthetic cafe", legalName: "Synthetic ltd", category: "Coffee", status: "active", description: "Synthetic business", tags: [], brandTint: "#26765f", published: false, version: 1, locationCount: 0, visibleLocationCount: 0, activeOfferCount: 0, ready: false, readinessIssues: [], locations: [], offers: [], journeys: [], ...privateFields };
  club = { periodStart: "2026-09-06T14:20:30.000Z", periodEnd: "2026-10-06T14:20:30.000Z", activationCount: 12, honouredCount: 8, uniqueMembers: 6, repeatMembers: 2, declaredSpendCount: 3, spendBands: { under_10: 1, "10_24": 1, "25_49": 0, "50_99": 0, "100_plus": 1 } };
  analytics = { partnerId, days: 30, from: "2026-09-07", to: "2026-10-06", profileViews: 40, offerViews: 20, reservations: 4, redemptions: 3, daily: [{ day: "2026-10-06", profileViews: 40, offerViews: 20, reservations: 4, redemptions: 3, ...privateFields }], ...privateFields };
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith("/partner-access")) return Response.json(access);
    if (url.endsWith("/workspace")) return Response.json(workspace);
    if (url.endsWith("/club/summary")) return Response.json(club);
    if (url.includes("/analytics?days=")) return Response.json(analytics);
    throw new Error("Unexpected synthetic endpoint");
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("partner performance report reader and page", () => {
  it("reauthorizes active read-only business access and projects only authoritative aggregates", async () => {
    const result = await getPartnerPerformanceReport({ partner: partnerId });
    expect(result.state).toBe("ready");
    if (result.state !== "ready") throw new Error("Expected report");
    expect(result.report).toMatchObject({ partnerId, businessName: "Synthetic cafe", club: { activationCount: 12, repeatMembers: 2 }, analytics: { profileViews: 40 } });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://rewards.example.test/v1/web/partner-access", `https://rewards.example.test/v1/web/partners/${partnerId}/workspace`,
      `https://rewards.example.test/v1/web/partners/${partnerId}/club/summary`, `https://rewards.example.test/v1/web/partners/${partnerId}/analytics?days=30`,
    ]);
    for (const [, init] of fetchMock.mock.calls) expect(init).toMatchObject({ cache: "no-store", redirect: "error", headers: { authorization: "Bearer synthetic-credential" } });
    for (const value of [...Object.values(privateFields), "synthetic-credential"]) expect(JSON.stringify(result)).not.toContain(value);
    expect(partnerPerformanceCsv(result.report)).toContain('"Customer activations","12"');
  });
  it.each([undefined, "false", "TRUE", "true ", "1"])("defaults reports off for %s without reads", async value => {
    vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", value);
    expect(isPartnerReportsEnabled()).toBe(false);
    expect(await getPartnerPerformanceReport()).toEqual({ state: "disabled" });
    expect(fetchMock).not.toHaveBeenCalled(); expect(mocks.credential).not.toHaveBeenCalled();
  });
  it("requires the existing Club gate too", async () => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "false");
    expect(await getPartnerPerformanceReport()).toEqual({ state: "disabled" }); expect(fetchMock).not.toHaveBeenCalled();
  });
  it("preserves authoritative zero activity as distinct from an unavailable reader", async () => {
    club = { ...club, activationCount: 0, honouredCount: 0, uniqueMembers: 0, repeatMembers: 0, declaredSpendCount: 0, spendBands: { under_10: 0, "10_24": 0, "25_49": 0, "50_99": 0, "100_plus": 0 } };
    analytics = { ...analytics, profileViews: 0, offerViews: 0, reservations: 0, redemptions: 0, daily: [] };
    const result = await getPartnerPerformanceReport();
    if (result.state !== "ready") throw new Error("Expected authoritative empty report");
    expect(result.report.club.activationCount).toBe(0);
    expect(partnerPerformanceCsv(result.report)).toContain('"Customer activations","0"');
    expect(renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))).toContain("No activations were recorded in this source period");
  });
  it.each([otherId, "../admin", [partnerId, otherId]])("never falls back from an explicit foreign or malformed business: %j", async partner => {
    expect((await getPartnerPerformanceReport({ partner })).state).toBe(partner === otherId ? "forbidden" : "invalid");
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/workspace"))).toBe(false);
  });
  it.each(["invited", "suspended", "revoked"])("denies %s assignment before business reads", async status => {
    access.assignments = [{ id: assignmentId, partner_id: partnerId, role: "owner", status }];
    expect(await getPartnerPerformanceReport({ partner: partnerId })).toEqual({ state: "forbidden" }); expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each(["closed", "suspended"])("denies an inactive %s business", async status => {
    workspace.status = status;
    expect(await getPartnerPerformanceReport({ partner: partnerId })).toEqual({ state: "forbidden" }); expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it.each([401, 403, 503, 500])("preserves refusal for downstream HTTP %i without fabricated figures", async status => {
    fetchMock.mockResolvedValue(new Response("private diagnostic", { status }));
    const result = await getPartnerPerformanceReport();
    expect(result.state).toBe(status === 401 ? "unauthenticated" : status === 403 ? "forbidden" : "unavailable");
    expect(JSON.stringify(result)).not.toContain("private"); expect(JSON.stringify(result)).not.toContain("activationCount");
  });
  it("rejects cross-business workspace and analytics replies", async () => {
    workspace.id = otherId;
    expect(await getPartnerPerformanceReport()).toEqual({ state: "unavailable" });
    workspace.id = partnerId; analytics.partnerId = otherId;
    expect(await getPartnerPerformanceReport()).toEqual({ state: "unavailable" });
  });
  it.each(["/club/summary", "/analytics?days=30"])("does not export partial reports when %s is unavailable", async suffix => {
    const normal = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string) => url.endsWith(suffix) ? Promise.resolve(new Response("synthetic private", { status: 500 })) : normal(url));
    expect(await getPartnerPerformanceReport()).toEqual({ state: "unavailable" });
    const response = await POST(request()); expect(response.status).toBe(503); expect(response.headers.get("content-disposition")).toBeNull();
    expect(await response.text()).not.toContain("synthetic private");
  });
  it.each(["0", "91", "3", "30.0", "30&all=true", ["30", "7"]])("rejects unbounded or ambiguous periods: %j", async days => {
    expect(await getPartnerPerformanceReport({ days })).toEqual({ state: "invalid" }); expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([7, 30, 90])("keeps exact source periods separate for %i calendar days", async days => {
    const from = new Date(Date.parse("2026-10-06") - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    analytics = { ...analytics, days, from };
    const result = await getPartnerPerformanceReport({ days: String(days) });
    if (result.state !== "ready") throw new Error("Expected report");
    const csv = partnerPerformanceCsv(result.report);
    expect(csv).toContain('"2026-09-06T14:20:30.000Z","2026-10-06T14:20:30.000Z","Rolling source interval"');
    expect(csv).toContain(`"${from}","2026-10-06","Inclusive UTC calendar dates"`);
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith(`/analytics?days=${days}`))).toBe(true);
    expect(result.report.analytics.daily).toHaveLength(1); // No missing-day zeroes invented.
  });
  it.each([
    { from: "2026-09-06" }, { to: "2026-02-30" }, { days: 7 },
    { daily: [{ day: "2026-09-06", profileViews: 1, offerViews: 0, reservations: 0, redemptions: 0 }] },
    { daily: Array.from({ length: 31 }, () => ({ day: "2026-10-06", profileViews: 0, offerViews: 0, reservations: 0, redemptions: 0 })) },
    { profileViews: Number.MAX_SAFE_INTEGER + 1 }, { offerViews: -1 },
  ])("rejects malformed periods, rows or unsafe counts: %j", async patch => {
    analytics = { ...analytics, ...patch }; expect(await getPartnerPerformanceReport()).toEqual({ state: "unavailable" });
  });
  it("rejects reversed Club periods and extra financial claims", async () => {
    club.periodStart = club.periodEnd;
    expect(await getPartnerPerformanceReport()).toEqual({ state: "unavailable" });
    club.periodStart = "2026-09-06T14:20:30.000Z"; club.actualRevenue = 99;
    expect(await getPartnerPerformanceReport()).toEqual({ state: "unavailable" });
  });
  it.each([{ honouredCount: 13 }, { uniqueMembers: 13 }, { repeatMembers: 5 }, { declaredSpendCount: 13 }, { periodStart: "2026-09-07T14:20:30.000Z" }])("rejects inconsistent Club summary counts or period: %j", async patch => {
    club = { ...club, ...patch }; expect(await getPartnerPerformanceReport()).toEqual({ state: "unavailable" });
  });
  it("renders the page and safe refusal, and redirects expired sessions to this report", async () => {
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ partner: partnerId }) }));
    expect(html).toContain("Synthetic cafe"); expect(html).toContain("Download CSV"); expect(html).not.toContain(privateFields.memberId);
    fetchMock.mockRejectedValue(new Error("private diagnostic"));
    const unavailable = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(unavailable).toContain("report is unavailable"); expect(unavailable).not.toContain("Download CSV"); expect(unavailable).not.toContain("private diagnostic");
    fetchMock.mockResolvedValue(new Response(null, { status: 401 }));
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow("REDIRECT:/auth/signin?reauth=1&next=%2Fpartners%2Fportal%2Freports%2Fperformance");
  });
});

describe("server CSV download controls", () => {
  it("reauthorizes every export including a revocation after the page was viewed", async () => {
    expect((await getPartnerPerformanceReport()).state).toBe("ready");
    const response = await POST(request()); expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store"); expect(response.headers.get("vary")).toContain("Cookie");
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8"); expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const csv = await response.text(); expect(csv).toContain("Customer-declared; not verified sales");
    for (const value of [...Object.values(privateFields), partnerId, "synthetic-credential"]) expect(csv).not.toContain(value);
    access.assignments = [];
    expect((await POST(request())).status).toBe(403);
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/partner-access"))).toHaveLength(3);
  });
  it("denies a foreign business export before analytics reads", async () => {
    const response = await POST(request(`partner=${otherId}&days=30`)); expect(response.status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each([
    `partner=${partnerId}&days=30&days=7`, `partner=${partnerId}&days=30&memberId=${otherId}`,
    `partner=${partnerId}`, `partner=${partnerId}&days=999`, `partner=${"a".repeat(1100)}&days=30`,
  ])("bounds/rejects malformed form data %s", async body => {
    expect((await POST(request(body))).status).toBe(400); expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each<Record<string, string>>([{ origin: "https://foreign.example.test" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }, { "content-type": "application/json" }, { "content-length": "2048" }])("denies unsafe request headers %j", async headers => {
    expect([400, 403]).toContain((await POST(request(undefined, headers))).status); expect(fetchMock).not.toHaveBeenCalled();
  });
  it("denies requests without Origin and speculative GET/HEAD without reads", async () => {
    const req = request(); req.headers.delete("origin"); expect((await POST(req)).status).toBe(403);
    for (const response of [await GET(), await HEAD()]) { expect(response.status).toBe(405); expect(response.headers.get("cache-control")).toContain("no-store"); }
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("returns private errors while disabled or unauthenticated", async () => {
    vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", "false"); let response = await POST(request()); expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toContain("no-store"); expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", "true"); fetchMock.mockResolvedValue(new Response(null, { status: 401 }));
    response = await POST(request()); expect(response.status).toBe(401); expect(response.headers.get("content-disposition")).toBeNull();
  });
  it.each(["=1+1", " +SUM(A1:A2)", "\t@SUM(1)", "\r\n-2+3", "\uFEFF=2+2", "\u200B=2+2", "＝1+1", '="quoted",value'])("neutralizes formula entry %j", value => {
    expect(partnerReportCsvCell(value)).toMatch(/^"'/); expect(partnerReportCsvCell(value)).not.toMatch(/[\r\n\t]/);
  });
  it("escapes delimiters/quotes and neutralizes the authoritative business label in the CSV", async () => {
    expect(partnerReportCsvCell('Cafe, "East"')).toBe('"Cafe, ""East"""');
    workspace.name = '\t=HYPERLINK("https://synthetic.example.test","Cafe")';
    const response = await POST(request()); expect(response.status).toBe(200);
    const csv = await response.text(); expect(csv).toContain('"\'=HYPERLINK(""https://synthetic.example.test"",""Cafe"")"');
    expect(csv.split("\r\n").length).toBe(20); expect(new TextEncoder().encode(csv).byteLength).toBeLessThan(256_000);
  });
  it("refuses an oversized UTF-8 export without returning a truncated CSV", async () => {
    workspace.name = "界".repeat(200);
    const start = Date.parse("2026-07-09");
    analytics = { ...analytics, days: 90, from: "2026-07-09", profileViews: 90, offerViews: 90, reservations: 90, redemptions: 90,
      daily: Array.from({ length: 90 }, (_, index) => ({ day: new Date(start + index * 86_400_000).toISOString().slice(0, 10), profileViews: 1, offerViews: 1, reservations: 1, redemptions: 1 })) };
    expect((await getPartnerPerformanceReport({ days: "90" })).state).toBe("ready");
    const response = await POST(request(`partner=${partnerId}&days=90`));
    expect(response.status).toBe(503); expect(response.headers.get("content-disposition")).toBeNull();
    expect(await response.text()).not.toContain(workspace.name as string);
  });
});
