// Mocked catalogue transport only; no cloud, identity or database acceptance.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discoveryPartners } from "@/lib/rewards/discovery-partners";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), credential: vi.fn() }));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential, RewardsApiCredentialError: class extends Error {} }));
vi.mock("@/lib/rewards/private-api-transport", () => ({ rewardsApiFetch: mocks.fetch }));
import { getRewardsSnapshot } from "@/lib/rewards/gateway";

const venue = { id: "venue", name: "Business venue", address: "Test address", postcode: "LS1 1AA", primary: true };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  mocks.credential.mockResolvedValue("synthetic-session");
});
afterEach(() => vi.unstubAllEnvs());

async function snapshot(coordinates: Record<string, unknown>) {
  mocks.fetch.mockImplementation(async (url: string) => Response.json(
    url.includes("/points/balance") ? { available: 0, pending: 0, confirmed: 0, asOf: "2026-10-02" } :
    url.includes("/catalogue/partners") ? { items: [{ id: "11111111-1111-4111-8111-111111111111", name: "Test business", category: "Food", description: "Test offer", tags: [], tint: "#142c49", pointsPerVisit: 0, locations: [{ ...venue, ...coordinates }] }] } : { items: [] },
  ));
  return getRewardsSnapshot();
}

describe("discovery venue coordinate propagation", () => {
  it("retains a valid API venue pair and does not send device coordinates", async () => {
    const result = await snapshot({ latitude: 53.8, longitude: -1.5 });
    expect(result.partners[0].locations[0]).toEqual({ ...venue, latitude: 53.8, longitude: -1.5 });
    expect(mocks.fetch).toHaveBeenCalledTimes(5);
    for (const [, init] of mocks.fetch.mock.calls) {
      expect(init).toMatchObject({ method: "GET", cache: "no-store" });
      expect(init).not.toHaveProperty("body");
    }
  });
  it.each([{}, { latitude: 0 }, { latitude: null, longitude: 0 }, { latitude: "53.8", longitude: -1.5 }, { latitude: NaN, longitude: 0 }, { latitude: Infinity, longitude: 0 }, { latitude: 91, longitude: 0 }, { latitude: 0, longitude: -181 }])("drops invalid/missing coordinate pair %j, preserving the venue and offers", async (coordinates) => {
    const result = await snapshot(coordinates);
    expect(result.partners).toHaveLength(1);
    expect(result.partners[0].locations[0]).toEqual(venue);
  });
  it("accepts valid zero coordinates without substituting a location", async () => {
    expect((await snapshot({ latitude: 0, longitude: 0 })).partners[0].locations[0]).toMatchObject({ latitude: 0, longitude: 0 });
  });
  it("keeps only valid venue pairs through discovery composition", () => {
    const live = { slug: "partner", name: "Test business", category: "Food", distance: "LS1", area: "Test area", headline: "Test offer", detail: "Test terms", points: 0, tint: "#142c49", repeatVisit: "", locations: [{ latitude: 53.8, longitude: -1.5, privateField: "omit" }, { latitude: 999, longitude: 0 }] };
    const [result] = discoveryPartners([live]);
    expect(result.locations).toEqual([{ latitude: 53.8, longitude: -1.5 }]);
    expect(result).toMatchObject({ href: "/app/partner/partner", saveable: true, headline: "Test offer" });
    expect(live.locations).toHaveLength(2);
    expect(discoveryPartners([]).every((partner) => partner.locations === undefined)).toBe(true);
  });
});
