import { describe, expect, it } from "vitest";
import type { RewardPartner } from "@/lib/rewards/catalogue";
import { discoveryPartners } from "@/lib/rewards/discovery-partners";
import { LEEDS_PARTNER_SHOWCASE } from "@/lib/rewards/partner-showcase";

function live(overrides: Partial<RewardPartner> = {}): RewardPartner {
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
    const result = discoveryPartners([live()]);
    const uyare = result.filter((partner) => partner.name.toLocaleLowerCase("en-GB") === "uyare");
    expect(result).toHaveLength(LEEDS_PARTNER_SHOWCASE.length);
    expect(uyare).toHaveLength(1);
    expect(uyare[0]).toMatchObject({ headline: "Live member offer", saveable: true });
    expect(uyare[0]?.href).toMatch(/^\/app\/partner\/[0-9a-f-]+$/);
  });

  it("keeps additional governed partners after the launch catalogue", () => {
    const additional = live({ slug: "22222222-2222-4222-8222-222222222222", name: "New Place", officialBrand: undefined });
    const result = discoveryPartners([additional]);
    expect(result).toHaveLength(LEEDS_PARTNER_SHOWCASE.length + 1);
    expect(result.at(-1)).toMatchObject({ name: "New Place", saveable: true, href: `/app/partner/${additional.slug}` });
  });
});
