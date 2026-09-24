import { describe, expect, it } from "vitest";
import { attachOfficialPartnerBrands, officialPartnerBrand, officialPartnerLogoAsset } from "@/lib/rewards/official-partner-brands";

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
    const partner = { slug: "1", name: "Uyare", category: "Food", distance: "", area: "Leeds LS2 7AU", headline: "", detail: "", points: 0, tint: "#fff", repeatVisit: "" };
    const [result] = attachOfficialPartnerBrands([partner]);
    expect(result).toMatchObject({ ...partner, officialBrand: { key: "uyare" } });
  });
});
