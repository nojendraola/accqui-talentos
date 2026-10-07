import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.describe("public Rewards catalogue", () => {
  test.use({ viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: "reduce" } });

  test("is signed-out accessible and fits a mobile viewport", async ({ page }) => {
    await page.goto("/discover");
    await expect(page).toHaveURL(/\/rent-rewards#live-rewards$/);
    await expect(page.getByRole("heading", { level: 1, name: "Rent paid. Something back." })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Live partners and offers." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(results.violations.filter((violation) => ["critical", "serious"].includes(violation.impact ?? ""))).toEqual([]);
  });

  test("invalid partner identifiers reveal no catalogue data", async ({ page }) => {
    // Inspect the alias without following a main-to-Rewards cross-product
    // redirect into production. Exercise the canonical handler locally.
    const alias = await page.request.get("/discover/not-a-partner", { maxRedirects: 0 });
    expect([307, 308]).toContain(alias.status());
    expect(new URL(alias.headers().location, alias.url()).pathname).toBe("/rent-rewards/partners/not-a-partner");
    await page.goto("/rent-rewards/partners/not-a-partner");
    await expect(page).toHaveURL(/\/rent-rewards\/partners\/not-a-partner$/);
    await expect(page.getByRole("heading", { level: 1, name: "This partner is no longer available." })).toBeVisible();
    await expect(page.locator("main").getByText("not-a-partner", { exact: false })).toHaveCount(0);
  });
});
