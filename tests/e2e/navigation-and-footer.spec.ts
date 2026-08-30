import { test, expect } from "@playwright/test";

test.describe("Platform homepage navigation", () => {
  test("brand returns to the platform homepage", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Accqui home" })).toHaveAttribute("href", "/");
  });

  test("the three product journeys are reachable", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: /review your rent/i }).first()).toHaveAttribute("href", "/review");
    await expect(page.getByRole("link", { name: /open roles/i }).first()).toHaveAttribute("href", "/careers");
    await expect(page.getByRole("link", { name: /share your renting story/i }).first()).toHaveAttribute("href", "/story");
  });

  test("platform, research and belief sections exist", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#product")).toHaveCount(1);
    await expect(page.locator("#voices")).toHaveCount(1);
    await expect(page.locator("#why")).toHaveCount(1);
  });

  test("Move-In and Letters are homepage-only previews", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#move-in")).toBeVisible();
    await expect(page.locator("#letters")).toBeVisible();
    await expect(page.getByText("Concept preview · Move-In", { exact: true })).toBeVisible();
    await expect(page.getByText("Concept preview · Letters", { exact: true })).toBeVisible();
  });

  test("sign in goes directly to the applicant portal flow", async ({ page }) => {
    await page.goto("/");
    await expect(
      page.locator(".play-nav").getByRole("link", { name: /^Sign in$/ }),
    ).toHaveAttribute("href", "/auth/signin?next=/portal");
  });

  test("does not contain a founder section", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".cm-founder")).toHaveCount(0);
    await expect(page.getByText("From the founder", { exact: true })).toHaveCount(0);
  });
});

test.describe("Progressive homepage depth", () => {
  test("shows the decorative spatial hero on desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/");

    const scene = page.locator(".play-depth");
    await expect(scene).toBeVisible();
    await expect(scene).toHaveAttribute("aria-hidden", "true");
    await expect(scene.getByText("Experience becomes signal.")).toBeVisible();
  });

  test("removes the spatial hero from the mobile layout", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    await expect(page.locator(".play-depth")).toBeHidden();
  });

  test("stops decorative depth animation when reduced motion is requested", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/");

    await expect(page.locator(".play-depth__room")).toHaveCSS("animation-name", "none");
    const transitionDuration = await page.locator(".play-depth__rig").evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).transitionDuration),
    );
    expect(transitionDuration).toBeLessThan(0.001);
  });

  test("keeps the Move-In and letter previews interactive", async ({ page }) => {
    await page.goto("/");

    const hotspot = page.getByRole("button", { name: "Document Walls" });
    await hotspot.click();
    await expect(hotspot).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("1 / 6 documented", { exact: true })).toBeVisible();

    const letterChoice = page.getByRole("button", { name: "Unfair deposit deduction" });
    await letterChoice.click();
    await expect(letterChoice).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".ll-paper")).toBeVisible();
    await expect(page.getByRole("button", { name: "Finish draft" })).toBeVisible();
  });
});

test.describe("Platform footer", () => {
  test("contains active product, company and legal links", async ({ page }) => {
    await page.goto("/");
    const footer = page.locator(".cm-footer");
    await expect(footer.getByRole("link", { name: "Review your rent" })).toHaveAttribute("href", "/review");
    await expect(footer.getByRole("link", { name: "What we heard" })).toHaveAttribute("href", "/heard");
    await expect(footer.getByRole("link", { name: "Open roles" })).toHaveAttribute("href", "/careers");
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
