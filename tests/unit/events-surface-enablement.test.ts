// The two flags are independent, and the hosted combination is the one that
// broke.
//
// ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
// Splitting enablement from previews left the Discover journey navigation and
// the Events entry card still reading `isPreviewEnabled()`. The Events pages
// were live in hosted staging and the only way in had vanished: no Events
// entry point and no My tickets link.
//
// The end-to-end suite covers "My tickets visibility scope" and did not catch
// it, because CI sets BOTH flags — so the preview flag was true anyway. The
// failure only appears where the flags DIVERGE, which is exactly the hosted
// configuration: surfaces enabled, sample data forbidden.
//
// So this pins the divergence itself.

import { afterEach, describe, expect, it } from "vitest";

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
const ORIGINAL_PREVIEW = process.env.EVENTS_PREVIEW_ENABLED;
const ORIGINAL_SURFACE = process.env.EVENTS_SURFACE_ENABLED;

function setEnv(key: string, value: string | undefined) {
  if (value === undefined) delete (process.env as Record<string, unknown>)[key];
  else (process.env as Record<string, unknown>)[key] = value;
}

async function flags(nodeEnv: string | undefined, preview: string | undefined, surface: string | undefined) {
  setEnv("NODE_ENV", nodeEnv);
  setEnv("EVENTS_PREVIEW_ENABLED", preview);
  setEnv("EVENTS_SURFACE_ENABLED", surface);
  const fixtures = await import("@/lib/events/preview-fixtures");
  return { surfaces: fixtures.isEventsSurfaceEnabled(), samples: fixtures.isPreviewEnabled() };
}

afterEach(() => {
  setEnv("NODE_ENV", ORIGINAL_NODE_ENV);
  setEnv("EVENTS_PREVIEW_ENABLED", ORIGINAL_PREVIEW);
  setEnv("EVENTS_SURFACE_ENABLED", ORIGINAL_SURFACE);
});

describe("Events surface enablement is independent of previews", () => {
  it("THE HOSTED CASE: surfaces exist in production, and sample data does not", async () => {
    // The configuration that emptied Discover.
    const { surfaces, samples } = await flags("production", undefined, "true");
    expect(surfaces).toBe(true);
    expect(samples).toBe(false);
  });

  it("the preview flag alone no longer opens the surfaces", async () => {
    // Before the split this was the only opt-in, so anything still reading the
    // preview flag to decide whether a surface exists fails here.
    const { surfaces, samples } = await flags("development", "true", undefined);
    expect(surfaces).toBe(false);
    expect(samples).toBe(true);
  });

  it("a local preview opts in twice, and gets both", async () => {
    const { surfaces, samples } = await flags("development", "true", "true");
    expect(surfaces).toBe(true);
    expect(samples).toBe(true);
  });

  it("sample data stays impossible in production, whatever else is set", async () => {
    for (const preview of ["true", undefined]) {
      const { samples } = await flags("production", preview, "true");
      expect(samples).toBe(false);
    }
  });

  it("enablement is EXACT, and does not read NODE_ENV", async () => {
    for (const value of ["TRUE", "1", "yes", " true", ""]) {
      expect((await flags("production", undefined, value)).surfaces).toBe(false);
    }
    // Same answer in every runtime: this flag describes the deployment, not the
    // build. That is the whole reason it is separate.
    for (const env of ["production", "development", "test"]) {
      expect((await flags(env, undefined, "true")).surfaces).toBe(true);
    }
  });

  it("neither flag set means nothing is on", async () => {
    const { surfaces, samples } = await flags("production", undefined, undefined);
    expect(surfaces).toBe(false);
    expect(samples).toBe(false);
  });
});
