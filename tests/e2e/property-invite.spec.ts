import { test, expect } from "@playwright/test";

test.describe("Paused Move-In invitation routes", () => {
  test("property invitations do not expose the dormant product", async ({ page }) => {
    await page.goto(`/property/join/${"a".repeat(64)}`);
    await expect(page).toHaveURL(/\/auth\/signin\?next=(%2F|\/)portal$/);
  });

  test("record invitations do not expose the dormant product", async ({ page }) => {
    await page.goto(`/record/accept/${"a".repeat(64)}`);
    await expect(page).toHaveURL(/\/auth\/signin\?next=(%2F|\/)portal$/);
  });
});
