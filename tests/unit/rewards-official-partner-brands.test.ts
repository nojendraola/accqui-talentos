import { describe, expect, it } from "vitest";
import { attachOfficialPartnerBrands, officialPartnerBrand, officialPartnerLogoAsset, partnerIdentityMap, officialPartnerBrandForSource } from "@/lib/rewards/official-partner-brands";
import { LEEDS_PARTNER_SHOWCASE } from "@/lib/rewards/partner-showcase";

describe("official Rewards partner branding", () => {
  it.each([
    ["Uyare", "uyare"], ["Tharavadu", "tharavadu"], ["The Med Greek Street Food", "the-med"],
    ["Punjabi Heaven", "punjabi-heaven"], ["CRUMBB", "crumbb"], ["M Plus Matcha", "m-plus-matcha"],
    ["Indian Kirana", "indian-kirana"], ["Suraj", "suraj"],
  ])("maps %s to its reviewed official identity", (name, key) => {
    expect(officialPartnerBrand(name)?.key).toBe(key);
  });

  it("uses a wordmark fallback when an owned logo cannot be verified", () => {
    expect(officialPartnerBrand("Indian Kirana")?.logoUrl).toBeUndefined();
    expect(officialPartnerLogoAsset("indian-kirana")).toBeUndefined();
  });

  it("does not assign a logo to an unknown business", () => {
    expect(officialPartnerBrand("Unknown Test Business")).toBeUndefined();
  });

  it("attaches branding without replacing catalogue authority", () => {
    const partner = { slug: "11111111-1111-4111-8111-111111111111", name: "Renamed venue", category: "Food", distance: "", area: "Leeds LS2 7AU", headline: "", detail: "", points: 0, tint: "#fff", repeatVisit: "", tags: ["Fixture tag"] };
    const [result] = attachOfficialPartnerBrands([partner], [{ partnerId: partner.slug, sourceId: "uyare" }]);
    expect(result).toMatchObject({ ...partner, officialBrand: { key: "uyare", logoUrl: "/partner-logos/uyare.png" } });
    expect(partner).not.toHaveProperty("officialBrand");
  });

  it("does not infer an API business's official identity from its editable name", () => {
    const partner = { slug: "11111111-1111-4111-8111-111111111111", name: "Uyare", category: "Food", distance: "", area: "Leeds LS2 7AU", headline: "", detail: "", points: 0, tint: "#fff", repeatVisit: "" };
    expect(attachOfficialPartnerBrands([partner])[0]).not.toHaveProperty("officialBrand");
  });

  it("validates modern UUIDs and treats case variants as the same identity", () => {
    const id = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
    expect(partnerIdentityMap([{ partnerId: id.toUpperCase(), sourceId: "uyare" }]).get(id)).toBe("uyare");
    expect(() => partnerIdentityMap([{ partnerId: id, sourceId: "uyare" }, { partnerId: id.toUpperCase(), sourceId: "tharavadu" }])).toThrow("ambiguous");
  });

  it("keeps all sixteen approved static source identities and logo paths", () => {
    expect(LEEDS_PARTNER_SHOWCASE).toHaveLength(16);
    for (const source of LEEDS_PARTNER_SHOWCASE) {
      expect(officialPartnerBrandForSource(source.id)).toMatchObject({ key: source.id, logoUrl: source.logo!.src });
    }
    expect(officialPartnerBrandForSource("unapproved-source")).toBeUndefined();
  });

  it.each([
    [{ partnerId: "not-a-uuid", sourceId: "uyare" }],
    [{ partnerId: "11111111-1111-4111-8111-111111111111", sourceId: "unknown" }],
    [{ partnerId: "11111111-1111-4111-8111-111111111111", sourceId: "uyare" }, { partnerId: "11111111-1111-4111-8111-111111111111", sourceId: "tharavadu" }],
    [{ partnerId: "11111111-1111-4111-8111-111111111111", sourceId: "uyare" }, { partnerId: "22222222-2222-4222-8222-222222222222", sourceId: "uyare" }],
  ].map((identities) => ({ identities })))("refuses invalid/ambiguous mappings $identities", ({ identities }) => {
    expect(() => partnerIdentityMap(identities)).toThrow("Invalid or ambiguous");
  });
});
