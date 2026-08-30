import { test, expect } from "@playwright/test";

test.describe("Paused Move-In product", () => {
  for (const path of ["/property", "/property/new", "/record"]) {
    test(`${path} is outside the active product and returns to the portal`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/auth\/signin\?next=(%2F|\/)portal$/);
    });
  }

  test("active public pages do not advertise Move-In", async ({ page }) => {
    for (const path of ["/", "/home", "/careers"]) {
      await page.goto(path);
      await expect(page.locator('a[href^="/property"], a[href^="/record"]')).toHaveCount(0);
    }
  });
});
