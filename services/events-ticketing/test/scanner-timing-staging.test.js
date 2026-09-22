// Hosted staging scanning timing: a door that can be tested, and nothing else.
//
// A hosted deployment runs NODE_ENV=production — a production BUILD, not the
// production SITE — so the development branch is correctly closed to it, and
// `preparePack` could never run there. `preparePack` and `reconcileCheckouts`
// are the only two operations that require timing, so without a staging path
// the entire scanner is unreachable in hosted staging.
//
// What matters as much as it working is what it must NOT do: open a door is
// not permission to simulate a payment, a member, a staff identity or a
// Rewards balance. Each of those has its own flag, and this test asserts that
// turning timing on moves none of them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveScanningTiming } from "../src/scanning.js";
import { resolvePaymentProvider, resolveWebhookSecret } from "../src/stripe.js";
import { resolveRewardsAdapter } from "../src/rewards-adapter.js";
import { resolveMemberAuthorizer, resolveAuthorizer } from "../src/authorization.js";
import { resolveTicketSigner } from "../src/ticket-credentials.js";

/** The hosted staging shape: production runtime, staging timing, nothing else. */
const STAGING = Object.freeze({
  NODE_ENV: "production",
  EVENTS_SCANNER_TIMING: "staging",
  EVENTS_SCANNER_CHECKOUT_WINDOW_SECONDS: "300",
  EVENTS_SCANNER_EARLIEST_PREPARATION_SECONDS_BEFORE_START: "900",
  EVENTS_SCANNER_PACK_GRACE_AFTER_END_SECONDS: "3600",
});

describe("hosted staging scanning timing", () => {
  it("resolves in a PRODUCTION runtime, which is the whole point", () => {
    const timing = resolveScanningTiming(STAGING);
    assert.ok(timing, "hosted staging must be able to prepare a pack");
    assert.equal(timing.checkoutWindowSeconds, 300);
    assert.equal(timing.earliestPreparationSecondsBeforeStart, 900);
    assert.equal(timing.packGraceAfterEndSeconds, 3600);
  });

  it("names itself staging, and never production", () => {
    // The kind reaches the staff overview's label, so an operator is never
    // shown a policy this system has not had approved.
    assert.equal(resolveScanningTiming(STAGING).kind, "staging");
    assert.notEqual(resolveScanningTiming(STAGING).kind, "production");
  });

  it("is off by default: a production runtime alone resolves nothing", () => {
    assert.equal(resolveScanningTiming({ NODE_ENV: "production" }), null);
    assert.equal(resolveScanningTiming({ ...STAGING, EVENTS_SCANNER_TIMING: undefined }), null);
  });

  it("is EXACT, so a near-miss is off rather than nearly on", () => {
    // "production" is a real value now (test/production-trust-domain.test.js),
    // so its near-misses are the ones that must stay off.
    for (const value of ["STAGING", "Staging", " staging", "true", "PRODUCTION", "Production", " production", ""]) {
      assert.equal(
        resolveScanningTiming({ ...STAGING, EVENTS_SCANNER_TIMING: value }), null,
        `EVENTS_SCANNER_TIMING=${JSON.stringify(value)} must not enable timing`);
    }
  });

  it("refuses to start with a missing or malformed value, rather than guessing one", () => {
    for (const key of [
      "EVENTS_SCANNER_CHECKOUT_WINDOW_SECONDS",
      "EVENTS_SCANNER_EARLIEST_PREPARATION_SECONDS_BEFORE_START",
      "EVENTS_SCANNER_PACK_GRACE_AFTER_END_SECONDS",
    ]) {
      assert.throws(() => resolveScanningTiming({ ...STAGING, [key]: undefined }), new RegExp(key));
      assert.throws(() => resolveScanningTiming({ ...STAGING, [key]: "-5" }), new RegExp(key));
      assert.throws(() => resolveScanningTiming({ ...STAGING, [key]: "12.5" }), new RegExp(key));
    }
  });

  it("GRANTS NOTHING ELSE — no simulated payment, identity, staff or Rewards", () => {
    // The staging shape, plus every development flag set to "true" at once. If
    // scanning timing ever became a back door to one of these, this fails.
    const tempting = {
      ...STAGING,
      EVENTS_DEV_PAYMENTS: "true",
      EVENTS_DEV_MEMBER_AUTH: "true",
      EVENTS_DEV_STAFF_AUTH: "true",
      EVENTS_DEV_REWARDS_ADAPTER: "true",
      EVENTS_DEV_TICKET_ISSUANCE: "true",
      EVENTS_DEV_TICKET_SIGNING_KEY_FILE: "/nonexistent.pem",
    };
    assert.ok(resolveScanningTiming(tempting), "timing still resolves");
    assert.equal(resolvePaymentProvider(tempting), null, "no simulated payments");
    assert.equal(resolveWebhookSecret(tempting), null, "no development webhook secret");
    assert.equal(resolveRewardsAdapter(tempting).kind !== "development", true, "no development Rewards");
    assert.notEqual(resolveMemberAuthorizer(tempting).kind, "development", "no development member identity");
    assert.notEqual(resolveAuthorizer(tempting).kind, "development", "no development staff identity");
    // The signer is a separate hosted opt-in; the dev file path stays closed.
    assert.equal(resolveTicketSigner(tempting), null, "no development signing key");
  });

  it("leaves the development path exactly as it was", () => {
    const dev = {
      NODE_ENV: "development",
      EVENTS_DEV_SCANNER: "true",
      EVENTS_DEV_SCANNER_CHECKOUT_WINDOW_SECONDS: "60",
      EVENTS_DEV_SCANNER_EARLIEST_PREPARATION_SECONDS_BEFORE_START: "120",
      EVENTS_DEV_SCANNER_PACK_GRACE_AFTER_END_SECONDS: "180",
    };
    const timing = resolveScanningTiming(dev);
    assert.equal(timing.kind, "development");
    assert.equal(timing.checkoutWindowSeconds, 60);
    // And it is still refused in production without the staging flag.
    assert.equal(resolveScanningTiming({ ...dev, NODE_ENV: "production" }), null);
  });
});
