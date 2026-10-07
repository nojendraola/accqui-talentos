import { describe, expect, it } from "vitest";
import { discoveryPartners, matchesDiscoveryQuery, type MemberCataloguePartner } from "@/lib/rewards/discovery-partners";
import { APPROVED_PARTNER_IDENTITIES } from "@/lib/rewards/official-partner-brands";
import { LEEDS_PARTNER_SHOWCASE } from "@/lib/rewards/partner-showcase";

function live(overrides: Partial<MemberCataloguePartner> = {}): MemberCataloguePartner {
  return {
    slug: "11111111-1111-4111-8111-111111111111",
    name: "UYARE",
    category: "Restaurant",
    distance: "LS2",
    area: "Leeds",
    headline: "Live member offer",
    detail: "Live terms",
    points: 10,
    tint: "#16324F",
    repeatVisit: "Live journey",
    officialBrand: { key: "uyare", sourceUrl: "https://uyare.co.uk/" },
    ...overrides,
  };
}

describe("Rewards discovery partner composition", () => {
  it("shows every public launch partner when the live catalogue is empty", () => {
    const result = discoveryPartners([]);
    expect(result).toHaveLength(LEEDS_PARTNER_SHOWCASE.length);
    expect(result.every((partner) => partner.href.startsWith("/rent-rewards/partners/"))).toBe(true);
    expect(result.every((partner) => !partner.saveable)).toBe(true);
  });

  it("uses a matching governed partner without duplicating the public entry", () => {
    const result = discoveryPartners([live()], LEEDS_PARTNER_SHOWCASE, [{ partnerId: live().slug, sourceId: "uyare" }]);
    const uyare = result.filter((partner) => partner.name.toLocaleLowerCase("en-GB") === "uyare");
    expect(result).toHaveLength(LEEDS_PARTNER_SHOWCASE.length);
    expect(uyare).toHaveLength(1);
    expect(uyare[0]).toMatchObject({ headline: "Live member offer", saveable: true });
    expect(uyare[0]?.href).toMatch(/^\/app\/partner\/[0-9a-f-]+$/);
  });

  it("does not turn a same-name or name-branded API record into source identity", () => {
    expect(APPROVED_PARTNER_IDENTITIES).toEqual([]);
    const result = discoveryPartners([live()]);
    expect(result).toHaveLength(LEEDS_PARTNER_SHOWCASE.length + 1);
    expect(result[0]).toMatchObject({ slug: "uyare", saveable: false, href: "/rent-rewards/partners/uyare" });
    expect(result.at(-1)).toMatchObject({ slug: live().slug, saveable: true, headline: "Live member offer" });
  });

  it("keeps the mapped UUID and approved static logo through a display-name edit", () => {
    const renamed = live({ name: "Renamed venue", officialBrand: undefined });
    const result = discoveryPartners([renamed], LEEDS_PARTNER_SHOWCASE, [{ partnerId: renamed.slug, sourceId: "uyare" }]);
    expect(result).toHaveLength(LEEDS_PARTNER_SHOWCASE.length);
    expect(result[0]).toMatchObject({ slug: renamed.slug, name: renamed.name, saveable: true, officialBrand: { key: "uyare", logoUrl: "/partner-logos/uyare.png" } });
    expect(result.some((partner) => partner.slug === "uyare")).toBe(false);
  });

  it("does not revive the source offer when a mapped UUID is absent", () => {
    const result = discoveryPartners([], LEEDS_PARTNER_SHOWCASE, [{ partnerId: live().slug, sourceId: "uyare" }]);
    expect(result).toHaveLength(LEEDS_PARTNER_SHOWCASE.length - 1);
    expect(result.some((partner) => partner.slug === "uyare" || partner.slug === live().slug)).toBe(false);
    expect(result.every((partner) => !partner.saveable)).toBe(true);
    // A bounded response does not say whether the absent record was hidden,
    // suspended, outside this page, or never published. No state is invented.
    expect(JSON.stringify(result)).not.toMatch(/withdrawn|suspended/);
  });

  it("does not let an unrelated same-name record steal a mapped source slot", () => {
    const renamed = live({ name: "Renamed venue", officialBrand: undefined });
    const collision = live({ slug: "22222222-2222-4222-8222-222222222222", officialBrand: undefined });
    const result = discoveryPartners([collision, renamed], LEEDS_PARTNER_SHOWCASE, [{ partnerId: renamed.slug, sourceId: "uyare" }]);
    expect(result[0].slug).toBe(renamed.slug);
    expect(result.at(-1)?.slug).toBe(collision.slug);
    expect(result.at(-1)?.officialBrand).toBeUndefined();
    expect(result).toHaveLength(LEEDS_PARTNER_SHOWCASE.length + 1);
  });

  it("retains returned discovery tags through composition and searches them", () => {
    const tagged = live({ name: "Fixture place", tags: ["Coeliac friendly", "Study space"] });
    const [result] = discoveryPartners([tagged], []);
    expect(result.tags).toEqual(tagged.tags);
    expect(matchesDiscoveryQuery(result, "  COELIAC  ")).toBe(true);
    expect(matchesDiscoveryQuery(result, "study space")).toBe(true);
    expect(matchesDiscoveryQuery(result, "unknown term")).toBe(false);
    expect(matchesDiscoveryQuery(result, " ")).toBe(true);
    expect(matchesDiscoveryQuery(live(), "leeds")).toBe(true);
  });

  it("keeps additional governed partners after the launch catalogue", () => {
    const additional = live({ slug: "22222222-2222-4222-8222-222222222222", name: "New Place", officialBrand: undefined });
    const result = discoveryPartners([additional]);
    expect(result).toHaveLength(LEEDS_PARTNER_SHOWCASE.length + 1);
    expect(result.at(-1)).toMatchObject({ name: "New Place", saveable: true, href: `/app/partner/${additional.slug}` });
  });
});
