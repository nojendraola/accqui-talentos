// Spec 1 — Rewards sign-in entry and the local Careers sign-in flow.
//
// Verifies the Phase 1 fix (homepage NAV had no Sign-in link before) and the
// Phase 5 fix (form inputs get aria-invalid on validation failure).
//
// The Rewards feature page lives at `/rewards`; its sign-in entry targets
// the isolated Rewards host with `/app` as the return destination. Returning
// applicants use the local Careers entry with `/portal` as the destination.
//
// Does NOT test real magic-link delivery — that involves Resend + Supabase
// admin API and is exercised manually. We stop at the point where the server
// action would be called and verify the client-side error state instead.

import { test, expect } from "@playwright/test";

test.describe("Sign-in entry and form validation", () => {
  test("Rewards feature page loads", async ({ page }) => {
    await page.goto("/rewards");
    await expect(page.locator(".rewards-home")).toBeVisible();
  });

  test('"Sign in" link exists in the Rewards feature page nav', async ({ page }) => {
    await page.goto("/rewards");
    const signInLink = page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: /^Sign in$/ });
    await expect(signInLink).toBeVisible();
    await expect(signInLink).toHaveAttribute("href", "https://rewards.accqui.com/auth/signin?next=/app");
  });

  test("a returning applicant can reach local sign-in from Careers with /portal preserved", async ({ page }) => {
    await page.goto("/careers");
    const origin = new URL(page.url()).origin;
    const signInLink = page.getByRole("link", { name: "Sign in to your portal" });
    await expect(signInLink).toHaveAttribute("href", "/auth/signin?next=/portal");
    await signInLink.click();
    await expect(page).toHaveURL(`${origin}/auth/signin?next=/portal`);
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
      page.locator(".play-auth__body").getByRole("alert"),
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

  test("Rewards feature page skip-link targets the main content", async ({ page }) => {
    await page.goto("/rewards");
    const skipLink = page.locator(".rh-skip").first();
    await expect(skipLink).toHaveAttribute("href", "#main-content");
    // The target id must exist in the DOM.
    await expect(page.locator("#main-content")).toBeVisible();
  });
});
