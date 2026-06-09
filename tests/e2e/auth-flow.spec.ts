// Spec 1 — Sign-in flow entry from the homepage.
//
// Verifies the Phase 1 fix (homepage NAV had no Sign-in link before) and the
// Phase 5 fix (form inputs get aria-invalid on validation failure).
//
// Does NOT test real magic-link delivery — that involves Resend + Supabase
// admin API and is exercised manually. We stop at the point where the server
// action would be called and verify the client-side error state instead.

import { test, expect } from "@playwright/test";

test.describe("Sign-in entry from homepage", () => {
  test("homepage loads", async ({ page }) => {
    await page.goto("/");
    // The page renders without error; the play-hero region is the landmark
    // we anchor on (Phase 5 changed aria-labelledby to point to the h1).
    await expect(page.locator("header.play-hero")).toBeVisible();
  });

  test('"Sign in" link exists in the homepage nav', async ({ page }) => {
    await page.goto("/");
    // Phase 1 added .play-nav__signin to the right-side action cluster.
    // The link's accessible name comes from its aria-label, not the visible
    // text, so we query by accessible-name with role=link.
    const signInLink = page.getByRole("link", { name: "Sign in to your portal" });
    await expect(signInLink).toBeVisible();
    // Verify the href is the canonical sign-in URL, not the legacy /portal
    // bounce or anything else.
    await expect(signInLink).toHaveAttribute("href", "/auth/signin");
  });

  test("clicking the homepage Sign in goes to /auth/signin", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Sign in to your portal" }).click();
    await expect(page).toHaveURL(/\/auth\/signin(\?.*)?$/);
    // Page is the SignInForm — find the email input by label.
    await expect(page.getByLabel("Email")).toBeVisible();
  });

  test("invalid email submission sets aria-invalid on the email input", async ({ page }) => {
    await page.goto("/auth/signin");

    const emailInput = page.getByLabel("Email");
    // Sign-in form is password-only now (magic-link UI removed). Server
    // action validates email + password server-side. The <form> has
    // `noValidate` so HTML5 type="email" doesn't block submission, letting
    // our server validation run.
    await emailInput.fill("not-a-valid-email");
    // Fill password too so we get past length validation and hit the
    // email validation path.
    await page.getByLabel("Password").fill("any-valid-password-1234");

    // The primary CTA is now just "Sign in".
    await page.getByRole("button", { name: /^Sign in$/ }).click();

    // SignInForm sets aria-invalid on the input AND renders a role="alert"
    // when status.kind === "error". Either signal proves the validation
    // path fired; we wait for both.
    //
    // Note: Next.js mounts a router-announcer (also role="alert") on the
    // page, so we scope the alert query to within the auth shell to avoid
    // a strict-mode locator collision.
    await expect(emailInput).toHaveAttribute("aria-invalid", "true");
    await expect(
      page.locator(".play-auth__card").getByRole("alert"),
    ).toBeVisible();
  });

  test("form is a real <form> with noValidate (does not block on HTML5 validation)", async ({ page }) => {
    // Regression for a previous bug where the wizard form's type="url" inputs
    // were blocking valid LinkedIn URLs without https://. The sign-in form
    // similarly uses noValidate so server-side validation always runs.
    await page.goto("/auth/signin");
    const form = page.locator("form").first();
    const hasNoValidate = await form.evaluate((el: HTMLFormElement) => el.noValidate);
    expect(hasNoValidate).toBe(true);
  });

  test("homepage skip-link targets the hero (Group 8 A10 — landing-above-h1 bug)", async ({ page }) => {
    // Before the Group 8 fix, the skip-link href="#main" landed users
    // BELOW the hero (past the h1). It now targets #hero-content on the
    // <header className="play-hero"> so keyboard users land at the start
    // of meaningful content, immediately preceding the h1.
    await page.goto("/");
    const skipLink = page.locator(".play-skip").first();
    await expect(skipLink).toHaveAttribute("href", "#hero-content");
    // The target id must exist in the DOM.
    await expect(page.locator("#hero-content")).toBeVisible();
  });
});
