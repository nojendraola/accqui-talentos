import { describe, expect, it } from "vitest";
import { discoveryPartners, matchesDiscoveryQuery, type MemberCataloguePartner } from "@/lib/rewards/discovery-partners";
import { CATALOGUE_SOURCE_KEYS } from "@/lib/rewards/catalogue-source-key";

function live(overrides: Partial<MemberCataloguePartner> = {}): MemberCataloguePartner {
  return {
    slug: "11111111-1111-4111-8111-111111111111", name: "UYARE", category: "Restaurant",
    distance: "LS2", area: "Leeds", headline: "Live member offer", detail: "Live terms",
    points: 10, tint: "#16324F", repeatVisit: "Live journey", ...overrides,
  };
}

describe("GCP-only Rewards discovery composition", () => {
  it("never resurrects a static business when the live response is empty", () => {
    expect(discoveryPartners([])).toEqual([]);
  });
  it("renders all 16 returned businesses using their governed UUIDs", () => {
    const fixtures = CATALOGUE_SOURCE_KEYS.map((sourceKey, index) => live({
      slug: `11111111-1111-4111-8111-${String(index + 1).padStart(12, "0")}`, sourceKey,
      name: `Published fixture ${index + 1}`,
    }));
    const result = discoveryPartners(fixtures);
    expect(result).toHaveLength(16);
    expect(result.map((item) => item.href)).toEqual(fixtures.map((item) => `/app/partner/${item.slug}`));
    expect(result.every((item) => item.saveable)).toBe(true);
  });
  it("keeps the reviewed artwork through renaming without matching business names", () => {
    const renamed = live({ name: "Renamed venue", sourceKey: "uyare" });
    const collision = live({ slug: "22222222-2222-4222-8222-222222222222" });
    const result = discoveryPartners([renamed, collision]);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ slug: renamed.slug, name: renamed.name, officialBrand: { key: "uyare", logoUrl: "/partner-logos/uyare.png" } });
    expect(result[1].officialBrand).toBeUndefined();
  });
  it("retains current offers, hours, categories and tags without merging stale terms", () => {
    const tagged = live({ category: "Cafe", headline: "Latest 10% offer", tags: ["Coeliac friendly", "Study space"], ownedOpeningHours: [{ day: 1, opens: "09:00", closes: "12:00" }, { day: 1, opens: "17:00", closes: "22:00" }] });
    const [result] = discoveryPartners([tagged]);
    expect(result).toMatchObject({ headline: "Latest 10% offer", category: "Cafe", tags: tagged.tags });
    expect(result.visitHours?.weekdayDescriptions).toContain("Monday: 09:00–12:00, 17:00–22:00");
    expect(matchesDiscoveryQuery(result, "  COELIAC  ")).toBe(true);
    expect(matchesDiscoveryQuery(result, "study space")).toBe(true);
    expect(matchesDiscoveryQuery(result, "unknown term")).toBe(false);
    expect(matchesDiscoveryQuery(result, " ")).toBe(true);
  });
  it("does not pretend an unrecognised source key is reviewed artwork", () => {
    expect(discoveryPartners([live({ sourceKey: "unreviewed" })])[0].officialBrand).toBeUndefined();
  });
});
