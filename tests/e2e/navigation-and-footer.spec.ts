import { test, expect } from "@playwright/test";

test.describe("Rent Rewards and Events homepage", () => {
  test("presents the new proposition and primary journeys", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", {
      level: 1,
      name: /your rent earns rewards\. your rewards unlock experiences\./i,
    })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Accqui home" })).toHaveAttribute("href", "/");
    await expect(page.getByRole("link", { name: "Join free", exact: true }).first()).toHaveAttribute("href", "/auth/signup?next=/app");
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", "/auth/signin?next=/app");
    await expect(page.getByRole("link", { name: "Rewards", exact: true }).first()).toHaveAttribute("href", "/rent-rewards");
    await expect(page.getByRole("link", { name: "Explore events", exact: true }).first()).toHaveAttribute("href", "/app/events");
    await expect(page.getByRole("link", { name: "For businesses", exact: true }).first()).toHaveAttribute("href", "/partners");
  });

  test("contains the complete decision journey", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator("#how-it-works")).toBeVisible();
    await expect(page.locator("#events")).toBeVisible();
    await expect(page.locator("#about")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Know exactly what your points change." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Before you join." })).toBeVisible();
  });

  test("does not expose fabricated event inventory when no live service is configured", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator('[data-event-catalogue="not-connected"]')).toBeVisible();
    await expect(page.getByRole("heading", { name: "New events will appear here." })).toBeVisible();
    await expect(page.locator(".rh-event-card")).toHaveCount(0);
  });

  test("answers FAQs with native accessible disclosure controls", async ({ page }) => {
    await page.goto("/");
    const question = page.locator("summary", { hasText: "Can I use points for an event ticket?" });
    await question.click();
    await expect(page.getByText(/available points can reduce the ticket’s cash price/i)).toBeVisible();
  });

  test("removes decorative motion when reduced motion is requested", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    await expect(page.getByRole("link", { name: "Join free", exact: true }).first()).toHaveCSS("transition-duration", "0s");
  });

  test("keeps the former public homepage preserved but unrouted", async ({ page, request }) => {
    await page.goto("/");

    await expect(page.getByText("Renting in Britain is broken.", { exact: true })).toHaveCount(0);
    await expect(page.locator(".play-hero")).toHaveCount(0);
    expect((await request.get("/legacy-homepage")).status()).toBe(404);
  });

  test("footer contains active product, partner and legal links", async ({ page }) => {
    await page.goto("/");
    const footer = page.locator(".rh-footer");
    await expect(footer.getByRole("link", { name: "Rewards" })).toHaveAttribute("href", "/rent-rewards");
    await expect(footer.getByRole("link", { name: "Events" })).toHaveAttribute("href", "/app/events");
    await expect(footer.getByRole("link", { name: "For businesses" })).toHaveAttribute("href", "/partners");
    await expect(footer.getByRole("link", { name: "Careers" })).toHaveAttribute("href", "/careers");
    await expect(footer.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
    await expect(footer.getByRole("link", { name: "hello@accqui.com" })).toHaveAttribute("href", "mailto:hello@accqui.com");
  });
});

test.describe("Shared public navigation", () => {
  for (const path of ["/heard", "/privacy"]) {
    test(`${path} exposes only the active platform journeys`, async ({ page }) => {
      await page.goto(path);
      const nav = page.locator(".play-publicnav");
      await expect(nav).toBeVisible();
      await expect(nav.getByRole("link", { name: "Accqui platform home" })).toHaveAttribute("href", "/");
      await expect(nav.getByRole("link", { name: "Renter reviews" })).toHaveAttribute("href", "/review");
      await expect(nav.getByRole("link", { name: "Research" })).toHaveAttribute("href", "/story");
      await expect(nav.getByRole("link", { name: "Careers" })).toHaveAttribute("href", "/careers");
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
