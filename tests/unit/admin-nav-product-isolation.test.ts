import { describe, expect, it } from "vitest";

import { adminNavSections } from "@/lib/admin/nav";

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
