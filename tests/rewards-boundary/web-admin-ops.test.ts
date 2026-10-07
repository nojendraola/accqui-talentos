import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRentEarningRule, getAdminBusiness, getCurrentRentEarningRule, listAdminBusinesses, runAdminCommand } from "@/lib/rewards/web-admin-ops";

const fetchMock = vi.fn();
const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";

beforeEach(() => { vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test"); });
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("web admin operations client", () => {
  it("sends only the allowlisted command shape with the caller token and key", async () => {
    fetchMock.mockResolvedValue(Response.json({ status: "authorised", auditId: "a1", resourceId: partnerId }));
    const result = await runAdminCommand("tok", { type: "catalogue.partner.hide", resourceId: partnerId, reason: "Closed for refit" }, key, fetchMock);
    expect(result).toEqual({ state: "ok", data: { status: "authorised", auditId: "a1", resourceId: partnerId } });
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit & { headers: Record<string, string> }];
    expect(String(url)).toBe("https://rewards.example.test/v1/web/admin/ops/commands");
    expect(init.headers).toMatchObject({ authorization: "Bearer tok", "idempotency-key": key });
    expect(JSON.parse(String(init.body))).toEqual({ type: "catalogue.partner.hide", resourceId: partnerId, reason: "Closed for refit" });
    expect(init.redirect).toBe("error");
  });

  it("sends validated catalogue payloads through the governed command bridge", async () => {
    fetchMock.mockResolvedValue(Response.json({ status: "authorised", auditId: "a2", resourceId: partnerId }));
    await runAdminCommand("tok", {
      type: "catalogue.profile.update", resourceId: partnerId,
      payload: { displayName: "Test Cafe", category: "Cafe", description: "A local cafe for renters.", tags: "coffee", brandTint: "#10182b" },
    }, key, fetchMock);
    const [, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ type: "catalogue.profile.update", resourceId: partnerId, payload: { displayName: "Test Cafe" } });
  });

  it("loads a complete selected-business workspace", async () => {
    fetchMock.mockResolvedValue(Response.json({
      id: partnerId, name: "Test Cafe", legalName: "Test Cafe Ltd", category: "Cafe", status: "active",
      description: "A local cafe for renters.", tags: ["coffee"], brandTint: "#10182b", published: false,
      locationCount: 0, visibleLocationCount: 0, activeOfferCount: 0, activeJourneyCount: 0, version: 1,
      ready: false, readinessIssues: ["Approve a geocoded customer location"], locations: [], offers: [], journeys: [],
    }));
    const result = await getAdminBusiness("tok", partnerId, fetchMock);
    expect(result).toMatchObject({ state: "ok", data: { id: partnerId, legalName: "Test Cafe Ltd", offers: [] } });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`https://rewards.example.test/v1/web/admin/ops/local-catalogue/partners/${partnerId}`);
  });

  it.each([[401, "forbidden"], [403, "forbidden"], [503, "unavailable"], [500, "unavailable"]])("maps HTTP %i to %s", async (status, state) => {
    fetchMock.mockResolvedValue(new Response("x", { status }));
    await expect(listAdminBusinesses("tok", fetchMock)).resolves.toEqual({ state });
  });

  it.each([listAdminBusinesses, getCurrentRentEarningRule])("reserves disabled for an explicit operations gate response", async (read) => {
    fetchMock.mockResolvedValueOnce(Response.json({ code: "web_operations_unavailable" }, { status: 503 }));
    await expect(read("tok", fetchMock)).resolves.toEqual({ state: "disabled" });
    for (const body of [{ code: "database_unavailable" }, {}, { code: 503 }]) {
      fetchMock.mockResolvedValueOnce(Response.json(body, { status: 503 }));
      await expect(read("tok", fetchMock)).resolves.toEqual({ state: "unavailable" });
    }
  });

  it.each(["lost", "malformed", "outage"])("cannot confirm a write after %s acknowledgement", async (mode) => {
    if (mode === "lost") fetchMock.mockRejectedValue(new Error("private transport detail"));
    else fetchMock.mockResolvedValue(mode === "outage" ? Response.json({ code: "database_unavailable" }, { status: 503 }) : Response.json({ status: "authorised" }));
    await expect(runAdminCommand("tok", { type: "catalogue.partner.publish", resourceId: partnerId }, key, fetchMock)).resolves.toEqual({ state: "unavailable" });
    await expect(createRentEarningRule("tok", { pointsPerPound: 2, monthlyMaxPoints: 1800, reason: "Rule review" }, key, fetchMock)).resolves.toEqual({ state: "unavailable" });
  });

  it("accepts a full split-day week without discarding later periods", async () => {
    const hours = Array.from({ length: 14 }, (_, index) => ({ day: Math.floor(index / 2), opens: index % 2 ? "17:00" : "12:00", closes: index % 2 ? "22:00" : "14:00" }));
    fetchMock.mockResolvedValue(Response.json({ id: partnerId, name: "Test Cafe", legalName: "Test Cafe Ltd", category: "Cafe", status: "active", published: false, locationCount: 1, visibleLocationCount: 1, activeOfferCount: 0, ready: false, readinessIssues: [], locations: [{ id: key, name: "Venue", address: "Synthetic street", postcode: "AB1 2CD", status: "active", openingHours: hours, visible: true, primary: true }], offers: [], journeys: [] }));
    await expect(getAdminBusiness("tok", partnerId, fetchMock)).resolves.toMatchObject({ state: "ok", data: { locations: [{ openingHours: hours }] } });
  });

  it("rejects malformed business lists instead of rendering them", async () => {
    fetchMock.mockResolvedValue(Response.json({ items: [{ id: "not-a-uuid" }] }));
    await expect(listAdminBusinesses("tok", fetchMock)).resolves.toEqual({ state: "unavailable" });
  });

  it("parses readiness so the UI can refuse publishing an unready business", async () => {
    fetchMock.mockResolvedValue(Response.json({ items: [{ id: partnerId, name: "Test Cafe", category: "Cafe", status: "active", published: false, locationCount: 1, visibleLocationCount: 0, activeOfferCount: 0, ready: false, readinessIssues: ["Approve a geocoded customer location"], version: 2 }] }));
    const result = await listAdminBusinesses("tok", fetchMock);
    expect(result).toMatchObject({ state: "ok", data: [{ ready: false, readinessIssues: ["Approve a geocoded customer location"] }] });
  });

  it("fails closed without an API origin", async () => {
    vi.stubEnv("REWARDS_API_BASE_URL", "");
    await expect(listAdminBusinesses("tok", fetchMock)).resolves.toEqual({ state: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads and creates immutable rent earning-rule versions", async () => {
    const rule = { version: 3, pointsPerPound: 2, monthlyMaxPoints: 1800, effectiveAt: "2026-09-23T01:00:00.000Z", createdAt: "2026-09-23T01:00:00.000Z" };
    fetchMock.mockResolvedValueOnce(Response.json(rule)).mockResolvedValueOnce(Response.json({ ...rule, version: 4 }, { status: 201 }));

    await expect(getCurrentRentEarningRule("tok", fetchMock)).resolves.toEqual({ state: "ok", data: rule });
    await expect(createRentEarningRule("tok", { pointsPerPound: 2, monthlyMaxPoints: 1800, reason: "Launch economics adjustment" }, key, fetchMock))
      .resolves.toEqual({ state: "ok", data: { ...rule, version: 4 } });

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://rewards.example.test/v1/web/admin/ops/rent-earning-rules/current");
    const [url, init] = fetchMock.mock.calls[1] as [URL, RequestInit & { headers: Record<string, string> }];
    expect(String(url)).toBe("https://rewards.example.test/v1/web/admin/ops/rent-earning-rules");
    expect(init.headers).toMatchObject({ authorization: "Bearer tok", "idempotency-key": key, "content-type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual({ pointsPerPound: 2, monthlyMaxPoints: 1800, reason: "Launch economics adjustment" });
  });

  it("rejects earning rules outside the super-admin contract", async () => {
    fetchMock.mockResolvedValue(Response.json({ version: 1, pointsPerPound: 1, monthlyMaxPoints: 3001, effectiveAt: "2026-09-23T01:00:00.000Z", createdAt: "2026-09-23T01:00:00.000Z" }));
    await expect(getCurrentRentEarningRule("tok", fetchMock)).resolves.toEqual({ state: "unavailable" });
  });
});
