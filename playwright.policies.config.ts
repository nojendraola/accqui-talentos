import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/e2e", testMatch: "public-policies.spec.ts", timeout: 60_000, workers: 2,
  use: { baseURL: "http://localhost:3291", screenshot: "only-on-failure" },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"] } }, { name: "mobile", use: { ...devices["Pixel 7"] } }],
  // Opt-in reuse is only for the parent-owned localhost production build. The
  // default still starts a fresh server; never reuse a hosted environment.
  webServer: { command: "npx next dev --webpack -p 3291", url: "http://localhost:3291/legal", timeout: 120_000, reuseExistingServer: process.env.PLAYWRIGHT_POLICIES_REUSE_EXISTING_SERVER === "true",
    env: { WATCHPACK_POLLING: "1000", ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform", NEXT_PUBLIC_ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform" } },
});
