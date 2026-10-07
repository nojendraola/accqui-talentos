// Synthetic transport checks; no real identities, database, or cloud mutations.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), credential: vi.fn() }));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential, RewardsApiCredentialError: class extends Error {} }));
vi.mock("@/lib/rewards/private-api-transport", () => ({ rewardsApiFetch: mocks.fetch }));
import { getRewardsCatalogue } from "@/lib/rewards/gateway";
import { getRewardsViewModel } from "@/lib/rewards/view-model";

const id = (value: number) => `11111111-1111-4111-8111-${String(value).padStart(12, "0")}`;
const partner = (value: number, extra: Record<string, unknown> = {}) => ({
  id: id(value), sourceKey: "uyare", name: "Renamed fixture", category: "Cafe", description: "Current business description",
  tags: ["Study space"], tint: "#142c49", pointsPerVisit: 0,
  locations: [{ id: id(value + 100), name: "Owned venue", address: "Updated venue address", postcode: "LS1 1AA", primary: true, openingHours: [{ day: 1, opens: "17:00", closes: "22:00" }] }], ...extra,
});
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubEnv("ACCQUI_REWARDS_DESIGN_PREVIEW", "false"); mocks.credential.mockResolvedValue("synthetic-session");
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
describe("complete governed catalogue reads", () => {
  it("follows partner and offer pages with no-store and the member's own credential", async () => {
    mocks.fetch.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("partners")) return Response.json(parsed.searchParams.has("after") ? { items: [partner(2, { sourceKey: "crumbb" })] } : { items: [partner(1)], nextCursor: id(1) });
      return Response.json(parsed.searchParams.has("after") ? { items: [] } : { items: [], nextCursor: id(10) });
    });
    const result = await getRewardsCatalogue(); expect(result.partners.map((row) => row.id)).toEqual([id(1), id(2)]);
    expect(mocks.fetch).toHaveBeenCalledTimes(4);
    for (const [, options] of mocks.fetch.mock.calls) {
      expect(options).toMatchObject({ method: "GET", cache: "no-store" });
      expect(new Headers(options.headers).get("authorization")).toBe("Bearer synthetic-session");
    }
  });
  it.each(["bad", "repeat", "duplicate-id", "duplicate-key", "over-limit"])("refuses ambiguous or truncated pagination: %s", async (failure) => {
    mocks.fetch.mockImplementation(async (url: string) => {
      if (new URL(url).pathname.endsWith("offers")) return Response.json({ items: [] });
      if (failure === "bad") return Response.json({ items: [], nextCursor: "../private" });
      if (failure === "over-limit") return Response.json({ items: Array.from({ length: 51 }, (_, i) => partner(i + 1, { sourceKey: undefined })) });
      if (failure === "duplicate-key") return Response.json({ items: [partner(1), partner(2)] });
      const after = new URL(url).searchParams.has("after");
      return Response.json({ items: failure === "repeat" ? [] : [partner(1)], nextCursor: after && failure === "duplicate-id" ? undefined : id(1) });
    });
    await expect(getRewardsCatalogue()).rejects.toThrow(/catalogue/i);
  });
  it("keeps authoritative business information during a ledger outage, without a fabricated balance", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/points/")) return new Response(null, { status: 503 });
      return Response.json({ items: url.includes("/catalogue/partners") ? [partner(1)] : [] });
    });
    const model = await getRewardsViewModel();
    expect(model).toMatchObject({ mode: "unavailable", catalogueAvailable: true, balance: { available: 0 }, partners: [{ slug: id(1), name: "Renamed fixture", detail: "Current business description", area: "Updated venue address, LS1 1AA", headline: "View this business", officialBrand: { key: "uyare" } }] });
  });
  it("accepts published optional empty copy without dropping the member catalogue", async () => {
    mocks.fetch.mockImplementation(async (url: string) => Response.json({ items: url.includes("/partners") ? [partner(1, { description: "" })] : [{
      id: id(20), partnerId: id(1), partnerName: "Renamed fixture", category: "Cafe", tint: "#142c49", title: "10% off", type: "discount", description: "", terms: "", discountPercent: 10, validTo: "2026-10-26",
    }] }));
    await expect(getRewardsCatalogue()).resolves.toMatchObject({ partners: [{ description: "" }], offers: [{ description: "", terms: "" }] });
  });
  it("never restores source fixtures when the API is empty or unavailable", async () => {
    mocks.fetch.mockImplementation(async () => Response.json({ items: [] }));
    await expect(getRewardsCatalogue()).resolves.toEqual({ partners: [], offers: [] });
    mocks.fetch.mockImplementation(async () => new Response(null, { status: 503 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await getRewardsViewModel(); expect(result).toMatchObject({ mode: "unavailable", catalogueAvailable: false, partners: [], offers: [] });
  });
});
