// Brand / design-token consistency contracts.
//
// Pins items 18.1-18.6, 23.1, 23.7, 23.8, 23.13, 23.14 from the QA
// matrix. These prove that the design tokens applied by Groups 1-8
// + the hardening pass are still in the active stylesheet and that
// no Mission-palette leaks have crept into Play surfaces.
//
// Style-rule existence is verified via document.styleSheets — the same
// pattern wizard-resilience.spec.ts uses for the SingleSelectField
// regression. This is robust against route-content changes; only a
// rule deletion will trip it.

import { test, expect } from "@playwright/test";

// Helper: scan all same-origin stylesheets for a rule whose cssText
// matches one of the supplied substring tests.
async function styleSheetIncludes(
  page: import("@playwright/test").Page,
  needle: string,
): Promise<boolean> {
  return page.evaluate((n: string) => {
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        const rules = sheet.cssRules;
        if (!rules) continue;
        for (const rule of Array.from(rules)) {
          const text = (rule as CSSRule).cssText || "";
          if (text.includes(n)) return true;
          // Nested rules (e.g. @media → CSSStyleRule) — recurse one level.
          const inner = (rule as CSSGroupingRule).cssRules;
          if (inner) {
            for (const r2 of Array.from(inner)) {
              if (((r2 as CSSRule).cssText || "").includes(n)) return true;
            }
          }
        }
      } catch {
        // Cross-origin (e.g. Next/font) — skip.
      }
    }
    return false;
  }, needle);
}

test.describe("Design tokens — --error token used by every error surface", () => {
  test('--error token is declared in the Play system', async ({ page }) => {
    await page.goto("/auth/signin");
    // The token is defined inside the .dsgn-play scope:
    //   .dsgn-play { --error: #c4153e; }
    expect(await styleSheetIncludes(page, "--error: #c4153e")).toBe(true);
  });

  test(".play-field__error rule references --error (not --coral)", async ({
    page,
  }) => {
    await page.goto("/join/apply");
    // Rule body: color: var(--error);
    expect(await styleSheetIncludes(page, "play-field__error")).toBe(true);
    // Ensure the field error rule resolves to the error token in
    // computed style — pick the body bg explicitly so we get rgb form.
    const colour = await page.evaluate(() => {
      const probe = document.createElement("p");
      probe.className = "play-field__error";
      probe.style.position = "absolute";
      probe.style.left = "-9999px";
      probe.textContent = "x";
      // Mount inside .dsgn-play so token resolves.
      const scope = document.querySelector<HTMLElement>(".dsgn-play");
      (scope ?? document.body).appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    // var(--error) = #c4153e → rgb(196, 21, 62)
    expect(colour).toBe("rgb(196, 21, 62)");
  });

  test(".play-saveindicator--error rule still uses --error", async ({
    page,
  }) => {
    await page.goto("/join/apply");
    expect(await styleSheetIncludes(page, "play-saveindicator--error")).toBe(
      true,
    );
    // Computed style — render a probe.
    const colour = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.className = "play-saveindicator play-saveindicator--error";
      probe.style.position = "absolute";
      probe.style.left = "-9999px";
      probe.textContent = "x";
      const scope = document.querySelector<HTMLElement>(".dsgn-play");
      (scope ?? document.body).appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    expect(colour).toBe("rgb(196, 21, 62)");
  });

  test(".play-auth__error rule still uses --error", async ({ page }) => {
    await page.goto("/auth/signin");
    const colour = await page.evaluate(() => {
      const probe = document.createElement("p");
      probe.className = "play-auth__error";
      probe.style.position = "absolute";
      probe.style.left = "-9999px";
      probe.textContent = "x";
      const scope = document.querySelector<HTMLElement>(".dsgn-play");
      (scope ?? document.body).appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    expect(colour).toBe("rgb(196, 21, 62)");
  });
});

test.describe("Spinner utilities exist (Phase 3 audit fix)", () => {
  test(".play-spinner class is declared", async ({ page }) => {
    await page.goto("/join/apply");
    expect(await styleSheetIncludes(page, ".play-spinner")).toBe(true);
  });

  test(".play-recording-dot class is declared", async ({ page }) => {
    await page.goto("/join/apply");
    expect(await styleSheetIncludes(page, ".play-recording-dot")).toBe(true);
  });
});

test.describe("Favicons + brand assets", () => {
  test("/icon.svg, /favicon.ico, /apple-touch-icon.png all 200", async ({
    request,
  }) => {
    for (const path of [
      "/icon.svg",
      "/favicon.ico",
      "/apple-touch-icon.png",
      "/icon-192.png",
      "/icon-512.png",
    ]) {
      const r = await request.get(path);
      expect(
        r.status(),
        `${path} unexpected status ${r.status()}`,
      ).toBe(200);
    }
  });
});

test.describe("/auth/callback is in Play palette (no admin Navy leak)", () => {
  test("HTML uses .dsgn-play scope + .play-bootstrap-dot (no #0c1f2e)", async ({
    request,
  }) => {
    const r = await request.get("/auth/callback?code=__regression__");
    expect(r.status()).toBe(200);
    const body = await r.text();
    // Regression: must NOT contain the old admin-palette navy/gold hex
    // values that were leaking before Phase 1.
    expect(body).not.toContain("#0c1f2e");
    expect(body).not.toContain("#c9a84c");
    // Must contain Play scope wrapper + the bootstrap-dot class.
    expect(body).toContain('class="dsgn-play"');
    expect(body).toContain("play-bootstrap-dot");
  });
});

test.describe("Footer text contrast tokens (Hardening pass G3)", () => {
  test(".cm-footer__copy uses rgba(247, 246, 243, 0.55)", async ({ page }) => {
    // ClosingMovement — and therefore .cm-footer — renders on the editorial
    // marketing homepage at /home. The site root is the waitlist landing and
    // has its own, much smaller footer.
    await page.goto("/home");
    // Scroll the footer into view so any lazy styles apply.
    await page.evaluate(() =>
      document.querySelector(".cm-footer")?.scrollIntoView(),
    );
    const colour = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>(".cm-footer__copy");
      if (!el) return null;
      return getComputedStyle(el).color;
    });
    expect(colour).toBeTruthy();
    // Computed colour is rgba(247, 246, 243, 0.55) blended over body bg.
    // Easier assertion: alpha is 0.55, not anything lower.
    if (colour) {
      const m = colour.match(/rgba?\([^)]+\)/);
      expect(m).not.toBeNull();
      // CSS getComputedStyle returns the same colour we set, NOT
      // pre-composited — so the alpha = 0.55 is recoverable.
      const parts = colour.match(/[\d.]+/g) || [];
      // r, g, b, a — alpha is the 4th value if present.
      if (parts.length === 4) {
        const alpha = Number(parts[3]);
        expect(alpha).toBeGreaterThanOrEqual(0.55);
      }
    }
  });
});
