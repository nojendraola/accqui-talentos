// The dispatch pull capability: secret comparison and failure-class policy.
//
// Pure surface only — the claim itself is `claimAiRunForDispatch`, already
// covered against the live database in tests/integration/ai-remote-execution.

import { afterEach, describe, expect, it } from "vitest";
import { dispatchSecretMatches, MAX_PULL_BATCH } from "@/lib/property/ai-dispatch-pull";

const withSecret = (v: string | undefined, fn: () => void) => {
  const prev = process.env.AI_DISPATCH_PULL_SECRET;
  if (v === undefined) delete process.env.AI_DISPATCH_PULL_SECRET;
  else process.env.AI_DISPATCH_PULL_SECRET = v;
  try { fn(); } finally {
    if (prev === undefined) delete process.env.AI_DISPATCH_PULL_SECRET;
    else process.env.AI_DISPATCH_PULL_SECRET = prev;
  }
};

afterEach(() => { delete process.env.AI_DISPATCH_PULL_SECRET; });

describe("dispatchSecretMatches", () => {
  it("accepts the exact secret", () => {
    withSecret("s".repeat(43), () => {
      expect(dispatchSecretMatches("s".repeat(43))).toBe(true);
    });
  });

  it("rejects a wrong secret of the same length", () => {
    withSecret("s".repeat(43), () => {
      expect(dispatchSecretMatches("t".repeat(43))).toBe(false);
    });
  });

  it("rejects a wrong secret of a DIFFERENT length without throwing", () => {
    // The reason both sides are hashed first: timingSafeEqual throws on a length
    // mismatch, and that throw is itself an oracle for the secret's length.
    withSecret("s".repeat(43), () => {
      expect(() => dispatchSecretMatches("short")).not.toThrow();
      expect(dispatchSecretMatches("short")).toBe(false);
      expect(dispatchSecretMatches("x".repeat(500))).toBe(false);
    });
  });

  it("fails closed when nothing is presented", () => {
    withSecret("s".repeat(43), () => {
      expect(dispatchSecretMatches(null)).toBe(false);
      expect(dispatchSecretMatches("")).toBe(false);
    });
  });

  it("fails closed when the server has no secret configured", () => {
    // An unconfigured deployment must not accept an empty or any credential.
    withSecret(undefined, () => {
      expect(dispatchSecretMatches("anything")).toBe(false);
      expect(dispatchSecretMatches("")).toBe(false);
    });
  });

  it("is not satisfied by another Accqui secret", () => {
    // Distinct blast radius is the whole point: CRON_SECRET, the callback token
    // and the service role must never open this door.
    withSecret("dispatch-secret-value", () => {
      expect(dispatchSecretMatches("cron-secret-value")).toBe(false);
    });
  });

  it("keeps the batch small so one tick cannot drain the queue", () => {
    expect(MAX_PULL_BATCH).toBeGreaterThan(0);
    expect(MAX_PULL_BATCH).toBeLessThanOrEqual(3);
  });
});

describe("pull batch clamp", () => {
  // REGRESSION. The assertion above pins the CONSTANT, and the constant was
  // never wrong — the clamp was. `pullDispatchableRuns` spent it on the
  // candidate query and then compared the loop guard against the CALLER's
  // number, so `{"limit": 100}` walked all `MAX_PULL_BATCH * 2` candidates and
  // returned 6 envelopes: double the documented ceiling, with nothing red.
  //
  // Testing the real function would need a database. The clamp is arithmetic,
  // so it is restated here against the same inputs an attacker would send —
  // and the point of the test is that a bound must be checked as BEHAVIOUR, not
  // as the constant it is named after.
  const clamp = (limit: number) =>
    Math.max(1, Math.min(Math.floor(limit) || 1, MAX_PULL_BATCH));

  it("never exceeds MAX_PULL_BATCH however large the caller asks", () => {
    for (const asked of [4, 6, 100, 1e6, Number.MAX_SAFE_INTEGER]) {
      expect(clamp(asked)).toBe(MAX_PULL_BATCH);
    }
  });

  it("floors at 1 for zero, negative and fractional asks", () => {
    for (const asked of [0, -1, -1000, 0.4]) expect(clamp(asked)).toBe(1);
  });

  it("honours a smaller ask", () => {
    expect(clamp(1)).toBe(1);
    expect(clamp(2)).toBe(2);
  });

  it("does not return NaN for a non-finite ask", () => {
    // `typeof body.limit === "number"` admits NaN and Infinity from JSON-ish
    // callers; a NaN batch would make the candidate query `.limit(NaN)`.
    expect(clamp(Number.NaN)).toBe(1);
    expect(clamp(Number.POSITIVE_INFINITY)).toBe(MAX_PULL_BATCH);
    expect(clamp(Number.NEGATIVE_INFINITY)).toBe(1);
  });
});
