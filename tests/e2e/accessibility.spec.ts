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
//   /              — platform homepage
//   /review        — renter review and waitlist
//   /auth/signin   — most-used authenticated entry point
//   /join/apply    — application wizard root (Step 1)

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// Severities we fail the build on. Anything below is reported as a
// console warning so we can incrementally raise the bar without
// blocking releases.
const FAILING_IMPACTS = new Set(["critical", "serious"]);
const REPORT_ONLY_IMPACTS = new Set(["moderate", "minor"]);

// Wait for framer-motion entrance animations to finish before axe samples the
// page. Several containers (the hero CTAs, the nav) fade from opacity 0 → 1; if
// axe runs mid-fade it measures e.g. the dark "Join the list" button composited
// at fractional opacity over the paper background, which reads as a phantom
// (and intermittent) contrast violation that does NOT exist in the settled
// state. We poll until every present entrance container is fully opaque. Absent
// selectors (other routes) resolve immediately. Combined with the reduced-motion
// emulation below — which the hero honours by rendering opaque from first paint —
// this makes the audit deterministic and faithful to what users actually see.
async function waitForEntranceSettled(page: import("@playwright/test").Page) {
  try {
    await page.waitForFunction(
      () => {
        const sels = [".play-hero__ctas", ".play-nav", ".play-hero__inner"];
        return sels.every((s) => {
          const el = document.querySelector(s);
          if (!el) return true; // not on this route
          return parseFloat(getComputedStyle(el).opacity || "1") >= 0.99;
        });
      },
      { timeout: 5000 },
    );
  } catch {
    // Best-effort: if a container never reports settled (unexpected), fall
    // through and let axe run rather than failing the test on the wait itself.
  }
}

async function runAxe(page: import("@playwright/test").Page) {
  await waitForEntranceSettled(page);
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
  // Audit the settled, motion-reduced page. The hero honours reduced-motion by
  // rendering its content opaque from first paint (no opacity-0 entrance), which
  // removes the transient half-faded frames that made axe intermittently flag a
  // phantom contrast violation on the "Join the list" CTA. This also reflects
  // how motion-sensitive users actually experience the page.
  // Nested under contextOptions: `reducedMotion` is a browser-context option in
  // Playwright 1.60, not a top-level test fixture. As a bare key it type-checks
  // as an unknown fixture and fails `tsc -p tests/e2e` with TS2353.
  test.use({ contextOptions: { reducedMotion: "reduce" } });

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

  for (const route of ["/rent-rewards", "/events", "/partners"] as const) {
    test(`${route} has no critical/serious a11y violations`, async ({ page }) => {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      await runAxe(page);
    });
  }

  test("/review has no critical/serious a11y violations", async ({ page }) => {
    await page.goto("/review");
    await page.waitForLoadState("networkidle");
    await runAxe(page);
  });

  test("/waitlist has no critical/serious a11y violations", async ({ page }) => {
    await page.goto("/waitlist");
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
