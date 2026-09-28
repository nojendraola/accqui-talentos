import { expect, test } from "@playwright/test";

test("public marketplace navigation exposes every journey on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/rent-rewards");

  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
  await page.getByRole("button", { name: "Open navigation" }).click();
  const menu = page.locator("#market-navigation-menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("link", { name: "Rent rewards" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Events" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "For businesses" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Join free" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("reward search is reversible and reports empty results", async ({ page }) => {
  await page.goto("/rent-rewards");
  const search = page.getByPlaceholder("Search partners, food or areas");
  await search.fill("zzzz-no-match");
  await expect(page.getByRole("status")).toContainText("No places match those filters");
  await expect(page.getByRole("button", { name: "Clear search" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear all" })).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.locator(".market-partner-card")).toHaveCount(16);
});

test("partner sign-in explains the destination and preserves it through forgot password", async ({ page }) => {
  await page.goto("/auth/signin?next=%2Fpartners%2Fportal");
  await expect(page.locator(".play-auth__destination")).toContainText("Partner portal");
  await expect(page.getByRole("button", { name: "Show password" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Forgot?" })).toHaveAttribute(
    "href",
    "/auth/forgot?next=%2Fpartners%2Fportal",
  );
});

test("an empty events catalogue offers a useful next action", async ({ page }) => {
  await page.goto("/events");
  await expect(page.getByRole("status")).toContainText("No events are on sale right now");
  await expect(page.locator(".market-close").getByRole("link", { name: "Explore live rewards" })).toHaveAttribute(
    "href",
    "/rent-rewards#live-rewards",
  );
});
