// The OpenAPI drift gate, asserted from the unit suite.
//
// The CI step `npm run check:openapi` runs the SAME `runChecks()` this imports,
// so a red gate fails here too — a developer sees it in ~2s of vitest rather
// than only in CI. It also proves the script is importable WITHOUT running its
// CLI side effects (a broken `import.meta`/argv guard would `process.exit` here).
//
// The three things `runChecks` guards: every implemented /v1 route has a
// matching operation (and vice-versa, minus the documented allowlist); the
// `ApiErrorCode` union in response.ts equals the spec's enum; every `$ref`
// resolves. This test asserts the whole thing is currently GREEN, and pins the
// error-code half explicitly so a drift prints the offending codes.

import { describe, expect, it } from "vitest";
import { runChecks, apiErrorCodesFromSource } from "../../scripts/check-openapi-drift.mjs";
import { API_ERROR_CODES } from "@/lib/api/v1/response";

describe("OpenAPI drift check", () => {
  it("passes with no drift (the same gate CI runs)", () => {
    const { ok, errors } = runChecks();
    // Print the offenders if it ever fails — a bare `toBe(true)` hides them.
    expect(errors).toEqual([]);
    expect(ok).toBe(true);
  });

  it("reads the same API_ERROR_CODES the module exports", () => {
    // Guards the extraction regex itself: if response.ts's array is reshaped so
    // the script can no longer read it, the error-code check silently passes on
    // an empty read — this catches that.
    const fromScript = apiErrorCodesFromSource();
    expect(fromScript).toEqual([...API_ERROR_CODES]);
  });

  it("is importable without invoking the CLI (no process.exit on import)", () => {
    // Reaching this line at all is the assertion: a bad entrypoint guard would
    // have exited the worker during the import above.
    expect(typeof runChecks).toBe("function");
  });
});
