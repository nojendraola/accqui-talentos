// Spec 4 — Accessibility smoke test via axe-core.
//
// Runs axe on the public surfaces most likely to be hit by anonymous users.
//
// Severity bar (hardening pass raised the bar to AA-strict):
//   - critical → FAILS the build
//   - serious  → FAILS the build (was report-only at initial setup;
//                hardening pass cleared the SaveIndicator + footer
//                contrast findings that previously sat here)
//   - moderate / minor → logged for visibility, never fail.
//
// Routes covered:
//   /              — homepage
//   /auth/signin   — most-used authenticated entry point
//   /community     — public-facing signed-out CTA + content
//   /join/apply    — application wizard root (Step 1)

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// Severities we fail the build on. Anything below is reported as a
// console warning so we can incrementally raise the bar without
// blocking releases.
const FAILING_IMPACTS = new Set(["critical", "serious"]);
const REPORT_ONLY_IMPACTS = new Set(["moderate", "minor"]);

async function runAxe(page: import("@playwright/test").Page) {
  // Default rules are WCAG 2.1 A + AA. We disable the page-has-heading-one
  // rule on routes where the visible h1 lives inside a client component
  // that hasn't hydrated yet at the moment axe runs — handled per-route below.
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();

  const failing = results.violations.filter((v) =>
    FAILING_IMPACTS.has(v.impact || ""),
  );
  const reportOnly = results.violations.filter((v) =>
    REPORT_ONLY_IMPACTS.has(v.impact || ""),
  );

  if (reportOnly.length > 0) {
    // Surface non-failing findings so we know what to address next without
    // breaking the build. These print into Playwright's stdout reporter.
    console.warn(
      `[axe] ${reportOnly.length} non-failing violation(s) on ${page.url()}:`,
      reportOnly
        .map((v) => `${v.id} (${v.impact}, ${v.nodes.length} node(s))`)
        .join(", "),
    );
  }

  // Soft-fail message is more useful than a bare assertion failure.
  expect(
    failing,
    `Critical/serious a11y violations on ${page.url()}:\n` +
      failing
        .map(
          (v) =>
            `  ${v.id} [${v.impact}]: ${v.help}\n    → ${v.helpUrl}\n    nodes: ${v.nodes.length}`,
        )
        .join("\n"),
  ).toEqual([]);
}

test.describe("Accessibility — public routes (critical + serious only)", () => {
  test("homepage has no critical/serious a11y violations", async ({ page }) => {
    await page.goto("/");
    // Wait for client hydration so axe sees the live DOM (motion.nav etc.).
    await page.waitForLoadState("networkidle");
    await runAxe(page);
  });

  test("/auth/signin has no critical/serious a11y violations", async ({ page }) => {
    await page.goto("/auth/signin");
    await page.waitForLoadState("networkidle");
    await runAxe(page);
  });

  test("/community (signed-out) has no critical/serious a11y violations", async ({ page }) => {
    await page.goto("/community");
    await page.waitForLoadState("networkidle");
    await runAxe(page);
  });

  test("/join/apply has no critical/serious a11y violations", async ({ page }) => {
    await page.goto("/join/apply");
    await page.waitForLoadState("networkidle");
    // The flow hydrates client-side; wait for the first screen heading.
    // (New one-question-per-screen flow — was .play-stepshell__brand-row.)
    await page.waitForSelector(".play-flow__heading", { timeout: 10_000 });
    await runAxe(page);
  });

  test("/story has no critical/serious a11y violations", async ({ page }) => {
    await page.goto("/story");
    await page.waitForLoadState("networkidle");
    await page.waitForSelector("h2", { timeout: 10_000 });
    await runAxe(page);
  });
});
