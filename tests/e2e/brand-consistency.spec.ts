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

test.describe("/auth/callback completes OAuth on the server", () => {
  test("an invalid code redirects safely without reflecting the code", async ({
    request,
  }) => {
    const r = await request.get(
      "/auth/callback?code=__regression__&next=%2Fapp%2Fevents",
      { maxRedirects: 0 },
    );

    // The callback is deliberately a server route now. Rendering an
    // intermediary client page could lose the PKCE verifier while middleware
    // refreshed the incomplete auth cookie, causing Google sign-in loops.
    expect(r.status()).toBe(307);
    const location = r.headers().location ?? "";
    expect(location).toContain("/auth/signin?");
    expect(location).toContain("next=%2Fapp%2Fevents");
    expect(location).toContain("error=auth");
    expect(location).not.toContain("__regression__");
  });
});

test.describe("Rewards feature dark-surface contrast", () => {
  test("navigation and secondary copy use stable high-contrast colours", async ({ page }) => {
    await page.goto("/rewards");
    const colours = await page.evaluate(() => {
      const read = (selector: string) => {
        const element = document.querySelector<HTMLElement>(selector);
        return element ? getComputedStyle(element).color : null;
      };
      return {
        nav: read(".rh-nav__links"),
        detail: read(".rh-hero__detail"),
        assurance: read(".rh-hero__assurance"),
        chapterMeta: read(".rh-hero__bottom"),
      };
    });
    expect(colours).toEqual({
      nav: "rgb(247, 248, 246)",
      detail: "rgb(201, 207, 204)",
      assurance: "rgb(201, 207, 204)",
      chapterMeta: "rgb(180, 189, 184)",
    });
  });

  test("secondary footer text remains visibly distinct", async ({ page }) => {
    await page.goto("/rewards");
    await page.locator(".rh-footer").scrollIntoViewIfNeeded();
    await expect(page.locator(".rh-footer__bottom")).toHaveCSS(
      "color",
      "rgb(201, 207, 204)",
    );
  });
});
