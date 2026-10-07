// Mocked GET transport and real gateway/model projection; no hosted acceptance.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), credential: vi.fn() }));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential, RewardsApiCredentialError: class extends Error {} }));
vi.mock("@/lib/rewards/private-api-transport", () => ({ rewardsApiFetch: mocks.fetch }));
import { getRewardsViewModel } from "@/lib/rewards/view-model";
import { discoveryPartners, matchesDiscoveryQuery, partnerVisitHours } from "@/lib/rewards/discovery-partners";
import { enrichPartnersWithGoogle } from "@/lib/rewards/google-places";

const periods = Array.from({ length: 7 }, (_, day) => [
  { day, opens: "12:00", closes: "14:00" }, { day, opens: "17:00", closes: "22:00" },
]).flat();
const venue = { id: "fixture-venue", name: "Owned venue", address: "Fixture address", postcode: "LS1 1AA", primary: true };
const partner = { id: "11111111-1111-4111-8111-111111111111", name: "Fixture place", category: "Food", description: "Fixture description", tags: ["Study space"], tint: "#142c49", pointsPerVisit: 0 };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubEnv("ACCQUI_REWARDS_DESIGN_PREVIEW", "false");
  mocks.credential.mockResolvedValue("synthetic-session");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function catalogue(locations: unknown[]) {
  mocks.fetch.mockImplementation(async (url: string) => Response.json(
    url.includes("/points/balance") ? { available: 0, pending: 0, confirmed: 0, asOf: "2026-10-07" } :
    url.includes("/catalogue/partners") ? { items: [{ ...partner, locations }] } : { items: [] },
  ));
}

describe("catalogue owned fields from API to member discovery", () => {
  it("preserves tags, split schedules and primary-venue selection through enrichment", async () => {
    catalogue([{ ...venue, primary: false, name: "Secondary", openingHours: [{ day: 0, opens: "09:00", closes: "10:00" }] }, { ...venue, openingHours: periods }]);
    const model = await getRewardsViewModel();
    const enriched = await enrichPartnersWithGoogle(model.partners, {});
    const [result] = discoveryPartners(enriched, []);
    expect(model.mode).toBe("live");
    expect(result).toMatchObject({ tags: partner.tags, ownedOpeningHours: periods, ownedHoursLocationName: "Owned venue", visitHours: { source: "partner" } });
    expect(matchesDiscoveryQuery(result, "STUDY SPACE")).toBe(true);
    expect(partnerVisitHours(result, new Date("2026-10-05T11:00:00Z"))?.openNow).toBe(true);
    expect(mocks.fetch).toHaveBeenCalledTimes(5);
    for (const [, init] of mocks.fetch.mock.calls) {
      expect(init).toMatchObject({ method: "GET", cache: "no-store" });
      expect(init).not.toHaveProperty("body");
    }
  });
  it("uses the first returned venue only when there is no primary", async () => {
    catalogue([{ ...venue, primary: false, openingHours: periods }]);
    const model = await getRewardsViewModel();
    expect(model.partners[0].ownedOpeningHours).toEqual(periods);
  });
  it.each([true, false])("retains owned fields with Google available=%s, using owned status first", async (available) => {
    catalogue([{ ...venue, openingHours: periods }]);
    const googleFetch = vi.fn();
    if (available) googleFetch.mockResolvedValue(Response.json({ places: [{
      id: "fixture-google", displayName: { text: "Fixture place" }, formattedAddress: "Fixture address LS1 1AA", googleMapsUri: "https://maps.example.test/",
      currentOpeningHours: { openNow: false }, regularOpeningHours: { weekdayDescriptions: ["Monday: Closed"] },
    }] }));
    else googleFetch.mockRejectedValue(new Error("Fixture provider unavailable"));
    vi.stubGlobal("fetch", googleFetch);
    const model = await getRewardsViewModel();
    const [result] = await enrichPartnersWithGoogle(model.partners, {
      REWARDS_GOOGLE_PLACES_ENABLED: "true", GOOGLE_MAPS_PLACES_API_KEY: "fixture-key",
      GOOGLE_PLACES_PHOTO_PROXY_SECRET: "fixture-secret-longer-than-32-characters",
    });
    expect(result).toMatchObject({ tags: partner.tags, ownedOpeningHours: periods });
    expect(googleFetch).toHaveBeenCalledTimes(1);
    expect(result.google?.openNow).toBe(available ? false : undefined);
    expect(partnerVisitHours(result, new Date("2026-10-05T11:00:00Z"))).toMatchObject({ source: "partner", openNow: true });
  });
  it.each([undefined, null, [{ day: 1, opens: "12:00" }], [{ day: 8, opens: "12:00", closes: "14:00" }]])("does not turn invalid or missing owned hours into a closed schedule: %j", async (openingHours) => {
    catalogue([{ ...venue, openingHours }]);
    const model = await getRewardsViewModel();
    expect(model.mode).toBe("live");
    expect(model.partners[0].ownedOpeningHours).toBeUndefined();
    expect(partnerVisitHours(model.partners[0])).toBeUndefined();
  });
  it("does not borrow a different branch's hours when the primary has no schedule", async () => {
    catalogue([{ ...venue, primary: false, openingHours: periods }, { ...venue, id: "other-venue" }]);
    const model = await getRewardsViewModel();
    expect(model.partners[0].ownedOpeningHours).toBeUndefined();
  });
});
