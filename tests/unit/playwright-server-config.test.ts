import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function servers({ ci = "true", production = "false" } = {}) {
  vi.resetModules();
  vi.stubEnv("CI", ci);
  vi.stubEnv("PLAYWRIGHT_EXCLUDE_EVENTS", "false");
  vi.stubEnv("PLAYWRIGHT_PRODUCTION_SERVER", production);
  vi.stubEnv("PLAYWRIGHT_BASE_URL", "http://localhost:3338");
  vi.stubEnv("PLAYWRIGHT_REWARDS_PREVIEW_PORT", "3339");
  const { default: config } = await import("../../playwright.config");
  if (!Array.isArray(config.webServer)) throw new Error("Expected the existing Playwright server array");
  return config.webServer;
}

describe("Playwright test-server transport", () => {
  it("starts the dedicated Events CI dev server with explicit webpack, without extending readiness", async () => {
    const configured = await servers();
    expect(configured).toHaveLength(1);
    expect(configured[0]).toMatchObject({
      command: "npm run dev -- --webpack",
      url: "http://localhost:3338",
      timeout: 120_000,
      reuseExistingServer: false,
    });
  });

  it("uses webpack for both local dev servers while preserving preview isolation and reuse", async () => {
    const configured = await servers({ ci: "" });
    expect(configured).toHaveLength(2);
    expect(configured[0]).toMatchObject({ command: "npm run dev -- --webpack", reuseExistingServer: true });
    expect(configured[1]).toMatchObject({
      command: "npx next dev --webpack --port 3339",
      url: "http://localhost:3339/app/rent",
      timeout: 120_000,
      reuseExistingServer: true,
      env: { ACCQUI_REWARDS_DESIGN_PREVIEW: "true", ACCQUI_NEXT_DIST_DIR: ".next-rewards-preview" },
    });
  });

  it("leaves the production server on next start, never a dev bundler", async () => {
    const configured = await servers({ production: "true" });
    expect(configured).toHaveLength(1);
    expect(configured[0]).toMatchObject({
      command: "npx next start -p 3338",
      timeout: 120_000,
      reuseExistingServer: false,
    });
    expect(configured[0].command).not.toContain("--webpack");
  });
});
