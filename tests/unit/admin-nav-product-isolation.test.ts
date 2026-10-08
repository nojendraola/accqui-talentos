import { describe, expect, it } from "vitest";

import { adminNavSections, isActive, REWARDS_OFFERS_DESK_URL } from "@/lib/admin/nav";

const hrefs = (surface: "main" | "careers" | "rewards") =>
  adminNavSections(surface).flatMap((section) => section.links.map((link) => link.href));

describe("product-specific administration navigation", () => {
  it("exposes optional business loyalty only within explicitly enabled Rewards administration", () => {
    const loyalty = "/admin/rewards/loyalty";
    expect(hrefs("rewards")).not.toContain(loyalty);
    expect(adminNavSections("rewards", true).flatMap(section => section.links.map(link => link.href))).toContain(loyalty);
    for (const surface of ["main", "careers"] as const) {
      expect(adminNavSections(surface, true).flatMap(section => section.links.map(link => link.href))).not.toContain(loyalty);
    }
  });
  it("removes Rent Rewards from Careers administration", () => {
    expect(hrefs("careers")).toContain("/admin/applications");
    expect(hrefs("careers")).not.toContain("/admin/rewards");
    expect(hrefs("careers")).not.toContain(REWARDS_OFFERS_DESK_URL);
    expect(hrefs("careers")).not.toContain("/offers-desk");
  });

  it("opens the protected Rewards desk from the shared main admin navigation", () => {
    const links = adminNavSections("main").flatMap((section) => section.links);
    const desk = links.find((link) => link.label === "Offers desk");
    expect(desk).toEqual({ href: "https://rewards.accqui.com/offers-desk", label: "Offers desk", child: true });
    expect(hrefs("main")).not.toContain("/offers-desk");
    expect(isActive("/offers-desk", REWARDS_OFFERS_DESK_URL, links)).toBe(false);
  });

  it("renders only Rent Rewards administration in the Rewards deployment", () => {
    expect(hrefs("rewards")).toContain("/admin/rewards");
    expect(hrefs("rewards")).toContain("/admin/rewards/members");
    expect(hrefs("rewards")).toContain("/admin/rewards/messages");
    expect(hrefs("rewards").every((href) => href.startsWith("/admin/rewards"))).toBe(true);
    expect(hrefs("rewards")).not.toContain("/admin/applications");
  });

  it("keeps the existing combined navigation unchanged for the main deployment", () => {
    expect(hrefs("main")).toContain("/admin/rewards");
    expect(hrefs("main")).toContain("/admin/applications");
  });
});
