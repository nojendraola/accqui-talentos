import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listAdminBusinesses, runAdminCommand } from "@/lib/rewards/web-admin-ops";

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

  it.each([[401, "forbidden"], [403, "forbidden"], [503, "disabled"], [500, "unavailable"]])("maps HTTP %i to %s", async (status, state) => {
    fetchMock.mockResolvedValue(new Response("x", { status }));
    await expect(listAdminBusinesses("tok", fetchMock)).resolves.toEqual({ state });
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
});
