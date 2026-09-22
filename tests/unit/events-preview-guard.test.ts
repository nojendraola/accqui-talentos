// The development-only access guard for the Events customer preview.
//
// ── WHAT THIS GUARDS ────────────────────────────────────────────────────────
// The preview serves invented events, invented prices, invented orders and
// invented ticket codes. If it ever activated in production, a customer could
// be shown a ticket that admits nobody to an event that does not exist. So the
// guard has to fail closed in every direction, and "fail closed" has to mean
// something stronger than a truthy check:
//
//   - `NODE_ENV === "production"` is refused OUTRIGHT, even with the flag set.
//   - the flag must be the EXACT string "true". "TRUE", "1", "yes" and " true "
//     are all off, so a typo in an environment variable cannot switch on sample
//     data by accident.
//
// The browser-level consequence — the whole /app/events subtree returning 404
// when the flag is absent — is asserted in tests/e2e/events-journey.spec.ts and
// was also verified by hand by restarting the dev server without the flag.
// These tests pin the predicate that decision is made from.

import { afterEach, describe, expect, it } from "vitest";

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
const ORIGINAL_FLAG = process.env.EVENTS_PREVIEW_ENABLED;

/** `isPreviewEnabled()` reads process.env at call time, but the module is
 *  cached between tests, so the environment is set before a fresh import. */
async function isEnabled(nodeEnv: string | undefined, flag: string | undefined) {
  if (nodeEnv === undefined) delete (process.env as Record<string, unknown>).NODE_ENV;
  else (process.env as Record<string, unknown>).NODE_ENV = nodeEnv;
  if (flag === undefined) delete process.env.EVENTS_PREVIEW_ENABLED;
  else process.env.EVENTS_PREVIEW_ENABLED = flag;

  const fixtures = await import("@/lib/events/preview-fixtures");
  return fixtures.isPreviewEnabled();
}

async function fixturesThrow(nodeEnv: string | undefined, flag: string | undefined) {
  if (nodeEnv === undefined) delete (process.env as Record<string, unknown>).NODE_ENV;
  else (process.env as Record<string, unknown>).NODE_ENV = nodeEnv;
  if (flag === undefined) delete process.env.EVENTS_PREVIEW_ENABLED;
  else process.env.EVENTS_PREVIEW_ENABLED = flag;

  const fixtures = await import("@/lib/events/preview-fixtures");
  try {
    fixtures.previewEvents();
    return false;
  } catch {
    return true;
  }
}

afterEach(() => {
  (process.env as Record<string, unknown>).NODE_ENV = ORIGINAL_NODE_ENV;
  if (ORIGINAL_FLAG === undefined) delete process.env.EVENTS_PREVIEW_ENABLED;
  else process.env.EVENTS_PREVIEW_ENABLED = ORIGINAL_FLAG;
});

describe("the Events preview guard", () => {
  it("is ON only in a non-production runtime with the exact flag", async () => {
    expect(await isEnabled("development", "true")).toBe(true);
    expect(await isEnabled("test", "true")).toBe(true);
  });

  it("is OFF in production even when the flag is set", async () => {
    // The flag alone must never be enough. This is the assertion that stops a
    // stray production environment variable serving invented tickets.
    expect(await isEnabled("production", "true")).toBe(false);
  });

  it("is OFF when the flag is absent", async () => {
    expect(await isEnabled("development", undefined)).toBe(false);
  });

  for (const nearly of ["TRUE", "True", "1", "yes", "on", " true", "true ", "", "false"]) {
    it(`is OFF for the near-miss flag value ${JSON.stringify(nearly)}`, async () => {
      // Only the exact string counts. A case or whitespace difference in a
      // deployment variable must not be the thing that switches sample data on.
      expect(await isEnabled("development", nearly)).toBe(false);
    });
  }
});

describe("the fixtures themselves", () => {
  it("throw rather than return data when the preview is off", async () => {
    // Belt and braces: even if a route forgot to check isPreviewEnabled(),
    // asking for the data fails loudly instead of quietly serving it.
    expect(await fixturesThrow("development", undefined)).toBe(true);
    expect(await fixturesThrow("production", "true")).toBe(true);
  });

  it("return events when the preview is on", async () => {
    expect(await fixturesThrow("development", "true")).toBe(false);
  });
});
