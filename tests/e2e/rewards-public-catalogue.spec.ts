import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.describe("public Rewards catalogue", () => {
  test.use({ viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: "reduce" } });

  test("is signed-out accessible and fits a mobile viewport", async ({ page }) => {
    await page.goto("/discover");
    await expect(page).toHaveURL(/\/discover$/);
    await expect(page.getByRole("heading", { level: 1, name: "Find your next favourite place." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(results.violations.filter((violation) => ["critical", "serious"].includes(violation.impact ?? ""))).toEqual([]);
  });

  test("invalid partner identifiers reveal no catalogue data", async ({ page }) => {
    await page.goto("/discover/not-a-partner");
    await expect(page.getByRole("heading", { name: "Partner not found" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Browse published partners" })).toHaveAttribute("href", "/discover");
  });
});
