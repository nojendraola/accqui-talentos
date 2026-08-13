// Spec 1 — Sign-in flow entry from the marketing homepage.
//
// Verifies the Phase 1 fix (homepage NAV had no Sign-in link before) and the
// Phase 5 fix (form inputs get aria-invalid on validation failure).
//
// ── WHY THESE TESTS POINT AT /home AND NOT / ───────────────────────────────
// The site root is now the renting-reviews waitlist landing (`WaitlistLanding`,
// see src/app/page.tsx); the editorial marketing homepage — the one that owns
// the play-hero, the sticky play-nav and the skip-link — moved to /home
// (src/app/home/page.tsx renders `DesignPlay`). These assertions describe that
// marketing homepage, so they follow it. They are NOT a reason to put a
// play-hero back on the root.
//
// Does NOT test real magic-link delivery — that involves Resend + Supabase
// admin API and is exercised manually. We stop at the point where the server
// action would be called and verify the client-side error state instead.

import { test, expect } from "@playwright/test";

test.describe("Sign-in entry from the marketing homepage (/home)", () => {
  test("marketing homepage loads", async ({ page }) => {
    await page.goto("/home");
    // The page renders without error; the play-hero region is the landmark
    // we anchor on (Phase 5 changed aria-labelledby to point to the h1).
    await expect(page.locator("header.play-hero")).toBeVisible();
  });

  test('"Sign in" link exists in the marketing homepage nav', async ({ page }) => {
    await page.goto("/home");
    // Phase 1 added .play-nav__signin to the right-side action cluster.
    // The link's accessible name comes from its aria-label, not the visible
    // text, so we query by accessible-name with role=link.
    const signInLink = page.getByRole("link", { name: "Sign in to your portal" });
    await expect(signInLink).toBeVisible();
    // The destination is the /join hub's sign-in section, not /auth/signin
    // directly — "Turn /join into a Careers hub" (6b54182) made /join the
    // site's front door, and NAV.signIn in landingContent.ts is the single
    // source for both this nav and PublicNav. Still emphatically NOT the
    // legacy bare /portal bounce, which is what this test was written to
    // catch.
    await expect(signInLink).toHaveAttribute("href", "/join#signin");
  });

  test("a returning applicant can reach /auth/signin from the marketing homepage", async ({ page }) => {
    // The shipped journey is two hops, so the test walks two hops. Asserting
    // a direct /home → /auth/signin jump would be asserting a product that no
    // longer exists; asserting only the first hop would stop short of proving
    // the sign-in form is actually reachable.
    await page.goto("/home");
    await page.getByRole("link", { name: "Sign in to your portal" }).click();
    await expect(page).toHaveURL(/\/join#signin$/);

    // Hop 2 — the hub's applicant path.
    await page
      .getByRole("link", { name: /sign in to check your application/i })
      .click();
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

  test("marketing homepage skip-link targets the hero (Group 8 A10 — landing-above-h1 bug)", async ({ page }) => {
    // Before the Group 8 fix, the skip-link href="#main" landed users
    // BELOW the hero (past the h1). It now targets #hero-content on the
    // <header className="play-hero"> so keyboard users land at the start
    // of meaningful content, immediately preceding the h1.
    // DesignPlay owns this skip-link, so it lives at /home — see the file
    // header for why these tests moved off the root.
    await page.goto("/home");
    const skipLink = page.locator(".play-skip").first();
    await expect(skipLink).toHaveAttribute("href", "#hero-content");
    // The target id must exist in the DOM.
    await expect(page.locator("#hero-content")).toBeVisible();
  });
});
