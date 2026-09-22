// Playwright configuration for Accqui end-to-end regression coverage.
//
// Coverage scope (initial setup — accompanies Groups 1-6 audit fixes):
//   1. tests/e2e/auth-flow.spec.ts        — homepage sign-in entry + invalid-email aria-invalid
//   2. tests/e2e/community-signin.spec.ts — community signed-out CTA preserves ?next= path
//   3. tests/e2e/wizard-resilience.spec.ts — wizard brand-row sign-in + chip aria-checked CSS
//   4. tests/e2e/accessibility.spec.ts    — axe-core smoke test on public routes
//
// Tests run against the local Next 15 dev server which the webServer config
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

export default defineConfig({
  testDir: "./tests/e2e",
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
    // 15s per action / 30s per assertion is generous for a Next 15 dev build
    // (turbopack first-render compile can take a beat).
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
      testIgnore: /rewards-preview\//,
      use: { ...devices["Desktop Chrome"] },
    },
    // Rewards browser journeys run against a second, development-only server
    // with the design preview shell (no real session) and the Rewards route
    // handlers intercepted per test. They exercise the real client components,
    // validation, focus management and retry behaviour in a browser; they are
    // NOT live Auth, API or ledger evidence (that is staging acceptance).
    {
      name: "rewards-preview",
      testMatch: /rewards-preview\/.*\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: REWARDS_PREVIEW_URL },
    },
    {
      name: "rewards-preview-mobile",
      testMatch: /rewards-preview\/.*\.spec\.ts/,
      use: { ...devices["Pixel 7"], baseURL: REWARDS_PREVIEW_URL },
    },
  ],

  webServer: [
    {
      command: "npm run dev",
      url: BASE_URL,
      // Cold-start budget for `next dev` first compile (turbopack).
      timeout: 120_000,
      // Reuse an already-running dev server when iterating locally.
      reuseExistingServer: !isCI,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      command: `npx next dev --port ${REWARDS_PREVIEW_PORT}`,
      url: `${REWARDS_PREVIEW_URL}/app/rent`,
      timeout: 120_000,
      reuseExistingServer: !isCI,
      stdout: "ignore",
      stderr: "pipe",
      env: {
        ACCQUI_REWARDS_DESIGN_PREVIEW: "true",
        REWARDS_RENT_EVIDENCE_ENABLED: "true",
        REWARDS_API_BASE_URL: "http://127.0.0.1:9",
        ACCQUI_NEXT_DIST_DIR: ".next-rewards-preview",
      },
    },
  ],
});
