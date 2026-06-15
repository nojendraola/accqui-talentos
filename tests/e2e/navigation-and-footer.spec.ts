// Navigation + footer contracts on public routes.
//
// Pins items 1.3, 1.5, 1.6, 2.4, 2.5, 4.5, 5.11, 16.1 from the QA matrix:
//   - Homepage brand link to /
//   - Homepage primary nav CTA "Help build Accqui" → /join
//   - Homepage hash anchors target existing DOM ids
//   - Footer Contact = mailto:, Privacy = /privacy
//   - PublicNav present on 5 non-homepage public routes
//   - Sign-up "Already applied?" link present
//   - /beta signed-out PublicNav shows "Sign in" (default)
//
// These tests are static-route only — no real auth, no DB writes.

import { test, expect } from "@playwright/test";

test.describe("Homepage navigation", () => {
  test("brand link reads as Accqui and returns to /", async ({ page }) => {
    await page.goto("/");
    // The brand has aria-label="Accqui home" — accessible-name match is more
    // robust than text content (which has a "." dot accent inside a span).
    const brand = page.getByRole("link", { name: "Accqui home" });
    await expect(brand).toBeVisible();
    await expect(brand).toHaveAttribute("href", "/");
  });

  test('primary nav CTA "Help build Accqui" links to /join', async ({ page }) => {
    // The nav's bold action is now the contributor path (founder change).
    // The waitlist still lives in the hero form, the closing three-door, and
    // the footer.
    await page.goto("/");
    const cta = page.getByRole("link", { name: /help build accqui/i }).first();
    await expect(cta).toBeVisible();
    await expect(cta).toHaveAttribute("href", "/join");
  });

  test("hash anchors target existing DOM ids", async ({ page }) => {
    await page.goto("/");
    // NAV.links from landingContent.ts + the waitlist CTA anchor (#join).
    // Each id must exist somewhere on the page or the anchor scroll is a no-op.
    for (const id of ["philosophy", "product", "how", "join"]) {
      const target = page.locator(`#${id}`);
      // visible isn't required — just present in the DOM (some are deep down).
      expect(await target.count()).toBeGreaterThan(0);
    }
  });
});

test.describe("Homepage footer", () => {
  test("Company column Contact = mailto:hello@accqui.com", async ({ page }) => {
    await page.goto("/");
    const contact = page.getByRole("link", { name: "Contact" }).first();
    await expect(contact).toBeVisible();
    await expect(contact).toHaveAttribute("href", "mailto:hello@accqui.com");
  });

  test("Company column Privacy → /privacy", async ({ page }) => {
    await page.goto("/");
    const privacy = page.getByRole("link", { name: "Privacy" }).first();
    await expect(privacy).toBeVisible();
    await expect(privacy).toHaveAttribute("href", "/privacy");
  });

  test("Privacy link actually lands on /privacy", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Privacy" }).first().click();
    await expect(page).toHaveURL(/\/privacy$/);
  });
});

test.describe("PublicNav present on non-homepage public routes", () => {
  // The PublicNav component renders a sticky <nav class="play-publicnav">
  // — verifying the class presence is the regression contract for the
  // 6 mount points added in Phase 1.
  const ROUTES = ["/join", "/community", "/feedback", "/beta", "/privacy"];
  for (const path of ROUTES) {
    test(`${path} has PublicNav`, async ({ page }) => {
      await page.goto(path);
      const nav = page.locator(".play-publicnav");
      await expect(nav).toBeVisible();
      // And it always contains the brand lockup home-link.
      await expect(
        nav.getByRole("link", { name: /Accqui.*home/i }).first(),
      ).toBeVisible();
    });
  }
});

test.describe("/auth/signup", () => {
  test('subtitle contains "Already have an account? Sign in" link', async ({ page }) => {
    // Updated for the Resend-style auth redesign: the cross-link to
    // /auth/signin now lives in the AuthShell subtitle as plain "Sign in"
    // (no "instead →" suffix). The link still points back to /auth/signin.
    await page.goto("/auth/signup");
    const signinLink = page.getByRole("link", { name: /^Sign in$/ });
    await expect(signinLink).toBeVisible();
    const href = await signinLink.getAttribute("href");
    expect(href).toMatch(/^\/auth\/signin(\?.*)?$/);
  });
});

test.describe("/beta signed-out PublicNav", () => {
  test('signed-out visitors see default "Sign in" CTA (not Portal)', async ({ page }) => {
    // No cookies → guaranteed signed-out. /beta passes the auth-aware
    // props only when supabase.auth.getUser() returns a user.
    await page.context().clearCookies();
    await page.goto("/beta");
    const nav = page.locator(".play-publicnav");
    await expect(nav).toBeVisible();
    // Default href = /auth/signin
    const signInLink = nav.getByRole("link", { name: /Sign in/ }).first();
    await expect(signInLink).toBeVisible();
    await expect(signInLink).toHaveAttribute("href", "/auth/signin");
  });
});
