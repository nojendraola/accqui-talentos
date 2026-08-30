import { test, expect } from "@playwright/test";

test.describe("Platform homepage navigation", () => {
  test("brand returns to the platform homepage", async ({ page }) => {
    await page.goto("/home");
    await expect(page.getByRole("link", { name: "Accqui platform home" }).first()).toHaveAttribute("href", "/home");
  });

  test("the three product journeys are reachable", async ({ page }) => {
    await page.goto("/home");
    await expect(page.getByRole("link", { name: /review your rent/i }).first()).toHaveAttribute("href", "/");
    await expect(page.getByRole("link", { name: /explore careers/i }).first()).toHaveAttribute("href", "/careers");
    await expect(page.getByRole("link", { name: /share your renting story/i }).first()).toHaveAttribute("href", "/story");
  });

  test("platform and AI navigation anchors exist", async ({ page }) => {
    await page.goto("/home");
    await expect(page.locator("#platform")).toHaveCount(1);
    await expect(page.locator("#intelligence")).toHaveCount(1);
  });

  test("sign in goes directly to the applicant portal flow", async ({ page }) => {
    await page.goto("/home");
    await expect(
      page.getByRole("banner").getByRole("link", { name: /^Sign in$/ }),
    ).toHaveAttribute("href", "/auth/signin?next=/portal");
  });
});

test.describe("Platform footer", () => {
  test("contains active product, company and legal links", async ({ page }) => {
    await page.goto("/home");
    const footer = page.locator(".saas-footer");
    await expect(footer.getByRole("link", { name: "Renter reviews" })).toHaveAttribute("href", "/");
    await expect(footer.getByRole("link", { name: "What we heard" })).toHaveAttribute("href", "/heard");
    await expect(footer.getByRole("link", { name: "Careers" })).toHaveAttribute("href", "/careers");
    await expect(footer.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
    await expect(footer.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "mailto:hello@accqui.com");
  });
});

test.describe("Shared public navigation", () => {
  for (const path of ["/heard", "/privacy"]) {
    test(`${path} exposes only the active platform journeys`, async ({ page }) => {
      await page.goto(path);
      const nav = page.locator(".play-publicnav");
      await expect(nav).toBeVisible();
      await expect(nav.getByRole("link", { name: "Accqui platform home" })).toHaveAttribute("href", "/home");
      await expect(nav.getByRole("link", { name: "Renter reviews" })).toHaveAttribute("href", "/");
      await expect(nav.getByRole("link", { name: "Research" })).toHaveAttribute("href", "/story");
      await expect(nav.getByRole("link", { name: "Careers" })).toHaveAttribute("href", "/careers");
    });
  }
});

test.describe("Paused product routes", () => {
  for (const path of ["/community", "/feedback", "/beta"]) {
    test(`${path} redirects out of the active product`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(path === "/beta" ? /\/$/ : /\/home$/);
    });
  }
});
