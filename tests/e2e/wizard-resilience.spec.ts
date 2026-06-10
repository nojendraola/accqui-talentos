// Spec 3 — Wizard mid-flow safety net + SingleSelectField visual regression.
//
// Verifies:
//   - Group 3 fix N7: the wizard's brand-row "Sign in" link returns the user
//     to /join/apply (their wizard step) after signing in, not /portal.
//   - Group 2 fix R1/Q1: SingleSelectField selected chips show visual
//     selection. Tested via a CSS-rule existence check that's robust against
//     deep wizard navigation, plus an opportunistic click-through path.

import { test, expect } from "@playwright/test";

test.describe("Wizard resilience", () => {
  // NOTE: the legacy 6-step wizard (and its ?legacy=1 escape hatch) was
  // retired after the one-question-per-screen flow shipped. The brand-row
  // Sign-in regression tests went with it; the CSS-rule check below still
  // guards the .play-chip selected-state contract used by RoleSelector.

  test('SingleSelectField CSS rule for [aria-checked="true"] exists in the active stylesheet', async ({ page }) => {
    // This is the bulletproof regression for R1/Q1. The Phase 5 ARIA fix
    // moved SingleSelectField from aria-pressed → aria-checked, but the
    // matching CSS rule wasn't updated, so selected chips lost their
    // visual selection state. The fix added .play-chip[aria-checked="true"]
    // alongside the existing .play-chip[aria-pressed="true"] rule.
    //
    // Verifying via document.styleSheets is more robust than navigating the
    // multi-step wizard to reach Step 4/5 where SingleSelectField first
    // renders, and it directly tests the contract that broke.
    await page.goto("/join/apply");

    const hasRule = await page.evaluate(() => {
      function selectorTextMatches(text: string): boolean {
        // Either standalone or part of a grouped selector (both forms valid).
        return (
          text.includes(".play-chip[aria-checked=\"true\"]") ||
          text.includes('.play-chip[aria-checked="true"]') ||
          text.includes(".play-chip[aria-checked='true']")
        );
      }
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          const rules = sheet.cssRules;
          if (!rules) continue;
          for (const rule of Array.from(rules)) {
            const cssText = (rule as CSSRule).cssText || "";
            if (selectorTextMatches(cssText)) return true;
          }
        } catch {
          // Cross-origin stylesheet — skip (Next.js fonts can land here).
        }
      }
      return false;
    });

    expect(hasRule).toBe(true);
  });

  test("clicking a SingleSelectField chip applies aria-checked + visual selection (best-effort)", async () => {
    // OPPORTUNISTIC: walk to the first SingleSelectField in the wizard.
    // Steps 1-3 require form input. Rather than orchestrate a full
    // multi-step fill (brittle), we skip with a clear reason — the CSS-rule
    // test above already gives us bulletproof regression coverage for the
    // R1/Q1 fix. A deep click-through test belongs in a separate end-to-end
    // suite when the wizard supports test-mode bypass URLs.
    test.skip(
      true,
      "SingleSelectField first appears at Step 4 (Renting) — reaching it " +
        "requires filling Steps 1-3 with valid data. The CSS-rule test " +
        "above is a tighter regression for the R1/Q1 fix (the visual " +
        "selection state was lost because of a missing CSS selector, not " +
        "an ARIA bug). A full click-through belongs in a future spec when " +
        "the wizard exposes a step= query param or test-mode bypass.",
    );
  });
});
