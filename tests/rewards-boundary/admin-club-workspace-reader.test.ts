// Local dependency-double transport tests. No live Auth, GCP, SQL or RLS proof.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ guard: vi.fn(), bearer: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.guard }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.bearer }));
import {
  adminClubQuery, adminClubPageSchema, adminClubSummarySchema, listAdminClubActivity,
  getAdminClubSummary, getAdminClubWorkspace,
} from "@/lib/rewards/admin-club-workspace";

const id = "00000000-0000-4000-8000-000000000001";
const period = { periodStart: "2026-09-02T12:00:00.000Z", periodEnd: "2026-10-02T12:00:00.000Z" };
const item = { id, memberId: id, partnerId: id, offerId: id, status: "honoured",
  activatedAt: "2026-10-01T10:00:00.000Z", liveUntil: "2026-10-01T10:30:00.000Z", honouredAt: "2026-10-01T10:10:00.000Z",
  spendBand: "10_24", spendReportedAt: "2026-10-01T11:00:00.000Z" };
const summary = { ...period, activationCount: "9007199254740993", honouredCount: "2", uniqueMembers: "1", repeatMembers: "1", declaredSpendCount: "1",
  spendBands: { under_10: "0", "10_24": "1", "25_49": "0", "50_99": "0", "100_plus": "0" } };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("REWARDS_CLUB_ADMIN_ENABLED", "true");
  vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "true");
  vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", "false");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://synthetic-rewards.example.test");
  mocks.guard.mockResolvedValue({ role: "super_admin" });
  mocks.bearer.mockResolvedValue("SYNTHETIC_BEARER");
  mocks.fetch.mockImplementation(async (url: URL) => Response.json(url.pathname.endsWith("/summary")
    ? summary : { ...period, items: [item] }));
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("Club admin transport gates and private reader reuse", () => {
  it.each([undefined, "false", "TRUE", "1", " true", "true ", ""])("exact-true gate %s prevents auth, credentials and requests", async (flag) => {
    vi.stubEnv("REWARDS_CLUB_ADMIN_ENABLED", flag);
    expect(await listAdminClubActivity()).toEqual({ state: "disabled" });
    expect(await getAdminClubSummary()).toEqual({ state: "disabled" });
    expect(mocks.guard).not.toHaveBeenCalled();
    expect(mocks.bearer).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("also retains the existing independent operations gate", async () => {
    vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "false");
    expect(await listAdminClubActivity()).toEqual({ state: "disabled" });
    expect(mocks.guard).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("requires existing verified Super Admin authority before requesting a server bearer", async () => {
    mocks.guard.mockRejectedValue(new Error("PRIVATE_AUTH_DETAIL"));
    expect(await getAdminClubWorkspace({})).toEqual({ activity: { state: "forbidden" }, summary: { state: "forbidden" } });
    expect(mocks.bearer).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("uses the agreed endpoints, private transport options and the page's exact cohort for summary", async () => {
    const result = await getAdminClubWorkspace({ partnerId: id, status: "honoured", cursor: "synthetic_cursor" });
    expect(result.activity).toEqual({ state: "ready", data: { ...period, items: [item] } });
    expect(result.summary).toEqual({ state: "ready", data: summary });
    const [list, aggregate] = mocks.fetch.mock.calls as [URL, RequestInit][];
    expect(list[0].pathname).toBe("/v1/web/admin/ops/workspace/club");
    expect(Object.fromEntries(list[0].searchParams)).toEqual({ limit: "25", partnerId: id, status: "honoured", cursor: "synthetic_cursor" });
    expect(aggregate[0].pathname).toBe("/v1/web/admin/ops/workspace/club/summary");
    expect(Object.fromEntries(aggregate[0].searchParams)).toEqual({ partnerId: id, status: "honoured", periodEnd: period.periodEnd });
    for (const [, init] of [list, aggregate]) {
      expect(init).toMatchObject({ cache: "no-store", redirect: "error", headers: { authorization: "Bearer SYNTHETIC_BEARER", accept: "application/json" } });
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(init.method).toBeUndefined(); // fetch defaults to GET.
    }
    expect(JSON.stringify(result)).not.toContain("SYNTHETIC_BEARER");
  });
  it.each([[401, "forbidden"], [403, "forbidden"], [503, "unavailable"], [500, "unavailable"]] as const)("maps %s to %s without response details or zeroes", async (status, state) => {
    mocks.fetch.mockResolvedValue(Response.json({ message: "PRIVATE_DETAIL" }, { status }));
    expect(await getAdminClubWorkspace({})).toEqual({ activity: { state }, summary: { state } });
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
  it("leaves validated records readable when only the aggregate fails", async () => {
    mocks.fetch.mockImplementation(async (url: URL) => url.pathname.endsWith("/summary")
      ? new Response("PRIVATE_SQL_DETAIL", { status: 503 }) : Response.json({ ...period, items: [item] }));
    const result = await getAdminClubWorkspace({});
    expect(result.activity.state).toBe("ready");
    expect(result.summary).toEqual({ state: "unavailable" });
  });
  it("does not hide transport or malformed JSON failures as empty lists", async () => {
    mocks.fetch.mockRejectedValue(new Error("PRIVATE_TRANSPORT_DETAIL"));
    expect(await listAdminClubActivity()).toEqual({ state: "unavailable" });
    mocks.fetch.mockResolvedValue(new Response("not-json"));
    expect(await getAdminClubSummary()).toEqual({ state: "unavailable" });
    mocks.fetch.mockResolvedValue(Response.json({ ...period, items: [] }));
    expect(await listAdminClubActivity()).toEqual({ state: "ready", data: { ...period, items: [] } });
  });
});

describe("Club admin display contract and filter bounds", () => {
  it("strips extra identity, evidence, till and coordinate fields, preserving bigint counts", () => {
    const extra = { email: "private@example.test", reference: "RCL-PRIVATE", coordinates: [1.12345, 2.12345], documents: ["private/evidence"] };
    expect(adminClubPageSchema.parse({ ...period, items: [{ ...item, ...extra }], ...extra })).toEqual({ ...period, items: [item] });
    expect(adminClubSummarySchema.parse({ ...summary, ...extra })).toEqual(summary);
  });
  it.each([
    { ...item, status: "expired" }, { ...item, status: "activated" }, { ...item, memberId: "bad" },
    { ...item, honouredAt: item.liveUntil }, { ...item, liveUntil: item.activatedAt },
    { ...item, spendReportedAt: null }, { ...item, spendBand: "revenue" },
    { ...item, activatedAt: period.periodEnd }, { ...item, honouredAt: period.periodEnd },
  ])("refuses malformed activity without partial projection", (bad) => {
    expect(adminClubPageSchema.safeParse({ ...period, items: [item, bad] }).success).toBe(false);
  });
  it("rejects oversized pages, empty continuations, incorrect periods and impossible aggregate counts", () => {
    for (const payload of [{ ...period, items: Array(101).fill(item) }, { ...period, items: [], nextCursor: "a" },
      { ...period, periodStart: period.periodEnd, items: [] }, { ...period, items: [item], nextCursor: "bad/cursor" }]) {
      expect(adminClubPageSchema.safeParse(payload).success).toBe(false);
    }
    for (const payload of [{ ...summary, activationCount: 2 }, { ...summary, repeatMembers: "2" },
      { ...summary, declaredSpendCount: "2" }, { ...summary, honouredCount: "-1" },
      { ...summary, activationCount: "1" }]) expect(adminClubSummarySchema.safeParse(payload).success).toBe(false);
  });
  it.each([{ memberId: "private@example.test" }, { partnerId: [id] }, { status: ["honoured"] },
    { status: "expired" }, { limit: "0" }, { limit: "101" }, { limit: "01" }, { limit: 1 },
    { offset: "0" }, { role: "superadmin" }, { cursor: "a".repeat(513) }, { periodEnd: "2026-10-02" }])("rejects malformed query %j before auth/network", async (query) => {
    expect(adminClubQuery(query)).toBeNull();
    expect(await listAdminClubActivity(query as never)).toEqual({ state: "unavailable" });
    expect(mocks.guard).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("normalizes blank form values and UUID casing", () => {
    expect(adminClubQuery({ memberId: id.toUpperCase(), partnerId: "", offerId: "", status: "" })).toEqual({ memberId: id });
  });
  it("refuses response filters or periods that do not match the request", async () => {
    expect(await listAdminClubActivity({ status: "activated" })).toEqual({ state: "unavailable" });
    expect(await listAdminClubActivity({ partnerId: "00000000-0000-4000-8000-000000000002" })).toEqual({ state: "unavailable" });
    expect(await getAdminClubSummary({ periodEnd: "2026-10-02T11:00:00.000Z" })).toEqual({ state: "unavailable" });
  });
});
