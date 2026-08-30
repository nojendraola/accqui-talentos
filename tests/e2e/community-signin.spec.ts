import { test, expect } from "@playwright/test";

test.describe("Paused public product routes", () => {
  test("community returns to the platform homepage", async ({ page }) => {
    await page.goto("/community");
    await expect(page).toHaveURL(/\/home$/);
  });

  test("feature requests return to the platform homepage", async ({ page }) => {
    await page.goto("/feedback");
    await expect(page).toHaveURL(/\/home$/);
  });

  test("beta returns to the renter review and waitlist", async ({ page }) => {
    await page.goto("/beta");
    await expect(page).toHaveURL(/\/$/);
  });
});
