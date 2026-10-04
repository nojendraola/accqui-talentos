// Playwright configuration for Accqui end-to-end regression coverage.
//
// Coverage scope (initial setup — accompanies Groups 1-6 audit fixes):
//   1. tests/e2e/auth-flow.spec.ts        — homepage sign-in entry + invalid-email aria-invalid
//   2. tests/e2e/community-signin.spec.ts — community signed-out CTA preserves ?next= path
//   3. tests/e2e/wizard-resilience.spec.ts — wizard brand-row sign-in + chip aria-checked CSS
//   4. tests/e2e/accessibility.spec.ts    — axe-core smoke test on public routes
//
// Tests run against the local Next dev server which the webServer config
// auto-starts (and reuses if already running). Only Chromium is wired up at
// this stage — the existing fix scope is layout/behaviour and runs the same
// across engines; adding Firefox/WebKit can come later if cross-browser issues
// surface.
//
// CI vs local:
//   - locally: keeps the dev server running between runs (reuseExistingServer)
//   - in CI: spins up a fresh server, retries flaky tests up to 2x

import { defineConfig, devices } from "@playwright/test";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000";
const isCI = !!process.env.CI;
const REWARDS_PREVIEW_PORT = Number(process.env.PLAYWRIGHT_REWARDS_PREVIEW_PORT || 3100);
const REWARDS_PREVIEW_URL = `http://localhost:${REWARDS_PREVIEW_PORT}`;
// Serve an existing PRODUCTION build (`next build` first) instead of the dev
// server. Some behaviour exists only in a production bundle: the dev server
// references every chunk up front, so it could never show that an on-demand
// chunk was missing from the scanner's offline copy (21 September 2026).
const PRODUCTION_SERVER = process.env.PLAYWRIGHT_PRODUCTION_SERVER === "true";
const EXCLUDE_EVENTS = process.env.PLAYWRIGHT_EXCLUDE_EVENTS === "true";
// The Rewards preview server and projects run locally and in the general CI job
// (the one that excludes Events). The dedicated Events jobs never start it.
const REWARDS_PREVIEW = !isCI || EXCLUDE_EVENTS;

export default defineConfig({
  testDir: "./tests/e2e",
  // The Events specs need their own server configuration (preview flags, and
  // for the connected specs a booking service with PostgreSQL). CI runs them in
  // a dedicated job; the general job sets PLAYWRIGHT_EXCLUDE_EVENTS so they are
  // not run a second time against a server that cannot serve them.
  testIgnore: process.env.PLAYWRIGHT_EXCLUDE_EVENTS === "true" ? ["**/events-*.spec.ts"] : [],
  // Each test fully self-contained — parallelism is safe and keeps the
  // suite fast as we add more specs.
  fullyParallel: true,
  // CI: bail on `.only`, retry transient flakes. Local: more forgiving.
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 1 : undefined,

  reporter: isCI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],

  use: {
    baseURL: BASE_URL,
    // 15s per action / 30s per assertion allows for dev first-render compilation.
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    // Capture artefacts on failure for debugging — none on success.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },

  // 60s per test — wizard navigation + axe scans can be slow on a cold dev server.
  timeout: 60_000,

  projects: [
    {
      name: "chromium",
      // A project-level testIgnore REPLACES the top-level one, so the Events
      // exclusion has to be repeated here.
      testIgnore: EXCLUDE_EVENTS ? [/rewards-preview\//, /events-.*\.spec\.ts$/] : [/rewards-preview\//],
      use: { ...devices["Desktop Chrome"] },
    },
    // Rewards browser journeys run against a second, development-only server
    // with the design preview shell (no real session) and the Rewards route
    // handlers intercepted per test. They exercise the real client components,
    // validation, focus management and retry behaviour in a browser; they are
    // NOT live Auth, API or ledger evidence (that is staging acceptance).
    ...(REWARDS_PREVIEW ? [{
      name: "rewards-preview",
      testMatch: [/rewards-preview\/.*\.spec\.ts/, /rewards-daily-workspace\.spec\.ts/],
      use: { ...devices["Desktop Chrome"], baseURL: REWARDS_PREVIEW_URL },
    },
    {
      name: "rewards-preview-mobile",
      testMatch: [/rewards-preview\/.*\.spec\.ts/, /rewards-daily-workspace\.spec\.ts/],
      use: { ...devices["Pixel 7"], baseURL: REWARDS_PREVIEW_URL },
    }] : []),
  ],

  webServer: [
    {
      // Next 16.3.8's default Turbopack fails before browser tests in the
      // next/font/google Outfit module ("queries have exactly one entry").
      // The documented --webpack dev transport keeps the fonts and tests intact;
      // production builds and next start remain unchanged.
      command: PRODUCTION_SERVER ? `npx next start -p ${new URL(BASE_URL).port || "3000"}` : "npm run dev -- --webpack",
      url: BASE_URL,
      // Cold-start budget for `next dev` first compile.
      timeout: 120_000,
      // Reuse an already-running dev server when iterating locally.
      reuseExistingServer: !isCI,
      // PLAYWRIGHT_SERVER_LOG=true prints the server's request log (route, status,
      // compile time). CI sets it for the scanner step: without it, whether a
      // failure was a slow first compile or a server left over from an earlier
      // step could only be inferred.
      stdout: process.env.PLAYWRIGHT_SERVER_LOG === "true" ? "pipe" : "ignore",
      stderr: "pipe",
    },
    ...(REWARDS_PREVIEW ? [{
      command: `npx next dev --webpack --port ${REWARDS_PREVIEW_PORT}`,
      url: `${REWARDS_PREVIEW_URL}/app/rent`,
      timeout: 120_000,
      reuseExistingServer: !isCI,
      stdout: "ignore" as const,
      stderr: "pipe" as const,
      env: {
        ACCQUI_REWARDS_DESIGN_PREVIEW: "true",
        ACCQUI_PRODUCT_SURFACE: "rewards",
        NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
        ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
        REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED: "true",
        REWARDS_RENT_EVIDENCE_ENABLED: "true",
        REWARDS_API_BASE_URL: "http://127.0.0.1:9",
        ACCQUI_NEXT_DIST_DIR: ".next-rewards-preview",
      },
    }] : []),
  ],
});
