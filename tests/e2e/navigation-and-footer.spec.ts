import { test, expect } from "@playwright/test";
test.describe("Rewards feature navigation and current information", () => {
  test("keeps Rewards sign-in, partner and catalogue destinations", async ({ page }) => {
    await page.goto("/rewards");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Rent paid\.\s*Life opens up\./);
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("link", { name: "Accqui home" })).toHaveAttribute("href", "/");
    await expect(nav.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", "https://rewards.accqui.com/auth/signin?next=/app");
    await expect(nav.getByRole("link", { name: "Events", exact: true })).toHaveCount(0);
    await expect(page.locator("#how-it-works")).toBeVisible(); await expect(page.locator("#about")).toBeVisible();
    await expect(page.locator("#events, .rh-demo-ticket, .rh-event-card")).toHaveCount(0);
    await expect(page.locator(".rh-footer").getByRole("link", { name: "Privacy", exact: true })).toHaveAttribute("href", "/privacy");
  });
  test("answers the current rent-policy FAQ using native keyboard disclosure", async ({ page }) => {
    await page.goto("/rewards"); const question = page.locator("summary", { hasText: "How do I earn rewards from my rent?" });
    const disclosure = page.locator("details").filter({ has: question }); const answer = disclosure.locator("p");
    await expect(answer).toBeHidden(); await question.focus(); await question.press("Enter");
    await expect(disclosure).toHaveAttribute("open", ""); await expect(answer).toContainText("1 point for each whole £1"); await expect(answer).toContainText("1,500 points");
    await question.press("Enter"); await expect(answer).toBeHidden();
  });
  test("restores the renter homepage and keeps its mobile Rewards feature entry", async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/");
    await expect(page.locator(".dsgn-play .play-hero")).toBeVisible(); await expect(page.locator(".rewards-home")).toHaveCount(0);
    const link = page.locator(".cm-footer").getByRole("link", { name: "Rewards", exact: true }); await link.scrollIntoViewIfNeeded(); await expect(link).toBeVisible(); await link.click(); await expect(page).toHaveURL(/\/rewards$/);
    expect((await request.get("/legacy-homepage")).status()).toBe(404);
  });
});
test.describe("Shared public navigation", () => {
  for (const path of ["/heard", "/privacy"]) {
    test(`${path} exposes only the active platform journeys`, async ({
      page,
    }) => {
      await page.goto(path);
      const nav = page.getByRole("navigation", { name: "Site navigation" });
      await expect(nav).toBeVisible();
      await expect(
        nav.getByRole("link", { name: "Accqui home" }),
      ).toHaveAttribute("href", "/");
      await expect(
        nav.getByRole("link", { name: "Renter reviews" }),
      ).toHaveAttribute("href", "/review");
      await expect(nav.getByRole("link", { name: "Rewards", exact: true })).toHaveAttribute(
        "href",
        "https://rewards.accqui.com/rent-rewards",
      );
      await expect(nav.getByRole("link", { name: "Events", exact: true })).toHaveCount(0);
      await expect(nav.getByRole("link", { name: "For partners" })).toHaveAttribute("href", "https://rewards.accqui.com/partners");
      await expect(nav.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/signin?next=/portal");
      await expect(nav.getByRole("link", { name: "Careers" })).toHaveAttribute(
        "href",
        "/careers",
      );
    });
  }
});

test.describe("Paused product routes", () => {
  for (const path of ["/community", "/feedback", "/beta"]) {
    test(`${path} redirects out of the active product`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(path === "/beta" ? /\/review$/ : /\/$/);
    });
  }
});
