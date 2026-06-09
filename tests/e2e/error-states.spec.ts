// Error-state contracts.
//
// Pins items 5.13, 17.10, 18.8, 18.9, 19.2, 19.3, 19.4 from the QA
// matrix. These are all anonymous + idempotent — we never submit a real
// account or write to the DB.

import { test, expect } from "@playwright/test";

test.describe("Reset password mismatch", () => {
  test("/auth/reset shows error when passwords do not match", async ({
    page,
  }) => {
    await page.goto("/auth/reset");
    // Use the standard "use a label / role" approach.
    const newPw = page.getByLabel(/^New password/, { exact: false });
    const confirm = page.getByLabel(/^Confirm password/, { exact: false });
    await newPw.fill("password-one-1234");
    await confirm.fill("password-two-5678");
    await page.getByRole("button", { name: /set new password/i }).click();

    // Scoped to within the .play-auth__card so we don't collide with
    // Next.js's router-announcer also using role="alert".
    await expect(
      page.locator(".play-auth__body").getByRole("alert"),
    ).toContainText(/don't match|do not match/i);
  });
});

test.describe("Sign-up validation messages", () => {
  test("password too short shows length message", async ({ page }) => {
    await page.goto("/auth/signup");
    await page.getByLabel("Email").fill("regression-only@accqui-mock.dev");
    // 7 chars — below the 8 min the server enforces.
    await page.getByLabel(/password/i).fill("short7c");
    await page.getByRole("button", { name: /create account/i }).click();

    // The server returns a 200 with ok:false + a specific length message.
    await expect(
      page.locator(".play-auth__body").getByRole("alert"),
    ).toContainText(/8 and 200|8 characters|between 8/i);
  });
});

test.describe("Forgot password enumeration safety", () => {
  test(
    "any email returns the same enumeration-safe success",
    async ({ page }) => {
      await page.goto("/auth/forgot");
      // Use a non-existing email — must still succeed with the generic
      // "If that email is registered…" message. (Server is
      // enumeration-safe.)
      await page
        .getByLabel("Email")
        .fill("nonexistent-regression-only@accqui-mock.dev");
      await page.getByRole("button", { name: /send me a reset link/i }).click();

      // ForgotPasswordForm's success state renders inside
      // .play-auth__card with the friendly message.
      const successBody = page.locator(".play-auth__success-body").first();
      await expect(successBody).toContainText(/sent it to|on its way/i);
    },
  );
});

test.describe("Friendly not-found for booking link", () => {
  test("/book/<invalid-uuid> shows the friendly not-found with back link", async ({
    page,
  }) => {
    // UUID-shaped but guaranteed to not exist in the DB.
    await page.goto("/book/00000000-0000-0000-0000-000000000000");
    // Page renders inside the wizard hero with the Play headline.
    await expect(
      page.getByRole("heading", { name: /couldn['’]t find that/i }),
    ).toBeVisible();
    // Group 7 added a "← Back to Accqui" link to avoid a dead-end here.
    const backLink = page.getByRole("link", { name: /Back to Accqui/i });
    await expect(backLink).toBeVisible();
    await expect(backLink).toHaveAttribute("href", "/");
  });
});

test.describe("Unknown route returns 404", () => {
  test("/this-route-does-not-exist responds 404", async ({ request }) => {
    const r = await request.get(
      "/__regression-route-that-must-never-exist__",
      { maxRedirects: 0 },
    );
    expect(r.status()).toBe(404);
  });
});
