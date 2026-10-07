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

  test("mobile navigation exposes the right destinations without crowding the header", async ({ page }) => {
    await page.goto("/rent-rewards");
    const nav = page.getByRole("navigation", { name: "Accqui Rent Rewards", exact: true });
    for (const width of [320, 390, 430, 768]) {
      await page.setViewportSize({ width, height: 844 });
      const menu = nav.getByLabel("Menu", { exact: true });
      await expect(menu).toBeVisible();
      await expect(nav.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
      await expect(nav.getByRole("link", { name: "Events", exact: true })).not.toBeVisible();
      await menu.focus();
      await page.keyboard.press("Enter");
      const panel = nav.locator(".market-nav__mobile-links");
      await expect(panel.getByRole("link", { name: "Events", exact: true })).toHaveAttribute("href", /\/events$/);
      await expect(panel.getByRole("link", { name: "For businesses", exact: true })).toHaveAttribute("href", /\/partners$/);
      await expect(panel.getByRole("link", { name: "Join free", exact: true })).toHaveAttribute("href", /\/auth\/signup\?next=\/app\/rent$/);
      await expect(panel.getByRole("link", { name: "Help", exact: true })).toHaveAttribute("href", "/support");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      if (width === 390 && process.env.REWARDS_MOBILE_PREVIEW_DIR) await page.screenshot({ path: `${process.env.REWARDS_MOBILE_PREVIEW_DIR}/landing-390-menu.png` });
      await page.keyboard.press("Enter");
      await expect(panel).not.toBeVisible();
      if (width === 390 && process.env.REWARDS_MOBILE_PREVIEW_DIR) {
        await page.getByRole("heading", { level: 1 }).click();
        await page.screenshot({ path: `${process.env.REWARDS_MOBILE_PREVIEW_DIR}/landing-390-clean.png` });
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(nav.getByLabel("Menu", { exact: true })).not.toBeVisible();
    await expect(nav.getByRole("link", { name: "Events", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Join free", exact: true })).toBeVisible();
  });
});
