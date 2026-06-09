// Regression: M7 — Portal topbar at narrow widths must wrap, not overflow.
//
// Why this test exists (and isn't just in responsive-public.spec.ts):
// /portal, /portal/data, /portal/feedback are auth-gated. Signed-out
// requests redirect to /auth/signin (already covered for overflow by
// responsive-public.spec.ts). So we can't visit the signed-in topbar
// directly without a full auth fixture.
//
// What we CAN pin from CI is the CSS contract that makes the wrap work:
// `.play-portal__topbar` MUST have `flex-wrap: wrap` inside a
// `@media (max-width: 360px)` block. Any future refactor that removes the
// media query or changes the class breaks this test loud and early.
//
// This mirrors the SingleSelectField CSS-rule test in
// wizard-resilience.spec.ts — verifying the rule existence in the active
// stylesheet is more robust than trying to authenticate, render, and
// pixel-compare in CI.

import { test, expect } from "@playwright/test";

const NARROW = { width: 360, height: 740 };

test.describe("Portal topbar — narrow viewport contract (M7 pin)", () => {
  test.use({ viewport: NARROW });

  // We need a /portal stylesheet loaded. /auth/signin uses the same Play
  // design system (the .dsgn-play scope) so the portal.css is in the page.
  test('CSS rule `.play-portal__topbar { flex-wrap: wrap }` exists at max-width 360px', async ({
    page,
  }) => {
    await page.goto("/portal");
    // Auth-gated /portal redirects to /auth/signin?next=/portal. Both
    // routes load the same Play design system bundle.
    await expect(page).toHaveURL(/\/auth\/signin/);

    const hasRule = await page.evaluate(() => {
      function matchesSelector(text: string): boolean {
        // Accept either standalone or grouped selectors. We don't care
        // about descendant-combinator parents (e.g. `.dsgn-play
        // .play-portal__topbar`) — both forms are valid.
        return /\.play-portal__topbar\b/.test(text);
      }

      // Walk every stylesheet, look for a @media (max-width: 360px) block
      // containing a rule that targets `.play-portal__topbar` and applies
      // `flex-wrap: wrap`.
      for (const sheet of Array.from(document.styleSheets)) {
        let rules: CSSRuleList | null = null;
        try {
          rules = sheet.cssRules;
        } catch {
          // Cross-origin stylesheets throw on .cssRules access — skip.
          continue;
        }
        if (!rules) continue;

        for (const rule of Array.from(rules)) {
          // Only @media blocks
          if (!(rule instanceof CSSMediaRule)) continue;
          const media = rule.conditionText || rule.media?.mediaText || "";
          if (!/max-width:\s*360px/.test(media)) continue;

          // Look inside the media block for the topbar rule
          for (const inner of Array.from(rule.cssRules)) {
            if (!(inner instanceof CSSStyleRule)) continue;
            if (!matchesSelector(inner.selectorText)) continue;
            const flexWrap = inner.style.getPropertyValue("flex-wrap").trim();
            if (flexWrap === "wrap") {
              return true;
            }
          }
        }
      }
      return false;
    });

    expect(
      hasRule,
      "Expected `.play-portal__topbar` to have `flex-wrap: wrap` inside a `@media (max-width: 360px)` block. " +
        "If you renamed the class or moved this rule out of the media query, update src/app/designs/play/portal.css OR this test.",
    ).toBe(true);
  });

  test("/portal redirects to /auth/signin at 360px (auth gate still intact)", async ({
    page,
  }) => {
    await page.goto("/portal");
    // Accept either url-encoded (next=%2Fportal) or raw (next=/portal) —
    // Next 16's redirect() does either depending on the runtime path. We
    // only care that the user is bounced to /auth/signin with a next= hint.
    await expect(page).toHaveURL(/\/auth\/signin\?next=(%2F|\/)portal/);
  });

  test("/auth/signin (the redirect target from /portal) does not overflow at 360px", async ({
    page,
  }) => {
    // responsive-public.spec.ts covers /auth/signin overflow generally, but
    // this also pins the specific signed-out-portal flow.
    await page.goto("/auth/signin?next=/portal");
    await page.waitForLoadState("networkidle");

    const overflow = await page.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth - doc.clientWidth;
    });
    expect(
      overflow,
      `/auth/signin at 360px overflows horizontally by ${overflow}px`,
    ).toBeLessThanOrEqual(1);
  });
});
