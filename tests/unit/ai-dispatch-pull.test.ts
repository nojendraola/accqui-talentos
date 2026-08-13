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
