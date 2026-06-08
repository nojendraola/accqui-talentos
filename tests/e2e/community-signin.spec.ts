// Spec 2 — Community signed-out CTA preserves the destination via ?next=.
//
// Verifies the Group 3 fix (audit findings N1 + N2). Before the fix, both
// /community and /community/[postId] signed-out CTAs pointed to /portal,
// which 307-redirected to /auth/signin?next=/portal — losing the original
// community destination. The fix routes them directly to
// /auth/signin?next=/community (or the specific post URL).

import { test, expect } from "@playwright/test";

test.describe("Community signed-out CTA preserves destination", () => {
  test("/community signed-out CTA points to /auth/signin?next=/community", async ({ page }) => {
    await page.goto("/community");

    // The signed-out community page renders a "Sign in to continue →" Link
    // primary button inside a .play-card. We grab by accessible name.
    const cta = page.getByRole("link", { name: /sign in to continue/i });
    await expect(cta).toBeVisible();

    // Critical regression check: href is /auth/signin?next=/community,
    // NOT the prior /portal that lost the destination.
    await expect(cta).toHaveAttribute("href", "/auth/signin?next=/community");
  });

  test("/community/[postId] signed-out CTA preserves the post path in ?next=", async () => {
    // We don't depend on real seed data — visiting a deterministic non-
    // existent UUID would render the Next 15 not-found UI, not the
    // signed-out community-post state we want to assert against.
    //
    // Coverage for the next=/community/${postId} contract is therefore
    // partial via the static-route test above + the regression check below.
    // A deep test would require either a fixture post + service-role REST
    // cleanup, or a /community/__test__ preview route — both out of scope
    // for this regression pass.
    test.skip(
      true,
      "Requires either a seeded community post fixture or a test-mode " +
        "preview route. Tracked separately as a follow-up.",
    );
  });

  test("community signed-out CTA is NOT a bare /portal link (regression for the prior 2-hop bug)", async ({ page }) => {
    // Tighter regression assertion: prove the fix didn't slip back.
    await page.goto("/community");
    const cta = page.getByRole("link", { name: /sign in to continue/i });
    const href = await cta.getAttribute("href");
    expect(href).not.toBe("/portal");
    expect(href).toContain("/auth/signin");
    expect(href).toContain("next=");
  });
});
