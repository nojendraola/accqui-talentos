import { describe, expect, it } from "vitest";

import { adminNavSections } from "@/lib/admin/nav";

const hrefs = (surface: "main" | "careers" | "rewards") =>
  adminNavSections(surface).flatMap((section) => section.links.map((link) => link.href));

describe("product-specific administration navigation", () => {
  it("removes Rent Rewards from Careers administration", () => {
    expect(hrefs("careers")).toContain("/admin/applications");
    expect(hrefs("careers")).not.toContain("/admin/rewards");
  });

  it("renders only Rent Rewards administration in the Rewards deployment", () => {
    expect(hrefs("rewards")).toEqual(["/admin/rewards"]);
  });

  it("keeps the existing combined navigation unchanged for the main deployment", () => {
    expect(hrefs("main")).toContain("/admin/rewards");
    expect(hrefs("main")).toContain("/admin/applications");
  });
});
