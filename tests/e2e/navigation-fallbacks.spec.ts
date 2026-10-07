import { test, expect } from "@playwright/test";

test.describe("public navigation recovery in the actual Next application", () => {
  test("renders the modern not-found page and useful recovery destinations", async ({ page }) => {
    const response = await page.goto("/missing-public-navigation-qa");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Let’s find your next stop." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/");
    await expect(page.getByRole("link", { name: "Explore events" })).toHaveAttribute("href", "/events");
    await expect(page.getByRole("link", { name: "Get help" })).toHaveAttribute("href", "/support");
  });

  test("does not treat visiting a deletion result URL as an erasure receipt", async ({ page }) => {
    await page.goto("/account-deletion/confirmed");
    await expect(page.getByRole("heading", { name: "Check your account deletion result." })).toBeVisible();
    await expect(page.getByText("This page alone does not confirm that an account was deleted.", { exact: false })).toBeVisible();
    await expect(page.getByRole("link", { name: "Privacy and retention" })).toHaveAttribute("href", "/privacy");
  });

  for (const width of [320, 390, 768, 1440]) {
    test(`keeps every focused public destination visible at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/privacy");
      const nav = page.getByRole("navigation", { name: "Site navigation" });
      const links = nav.getByRole("link");
      await links.first().focus();
      for (let index = 0; index < await links.count(); index++) {
        const link = links.nth(index);
        await expect(link).toBeFocused();
        const bounds = await link.boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds!.x).toBeGreaterThanOrEqual(-1);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
        if (index + 1 < await links.count()) await page.keyboard.press("Tab");
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }
});
