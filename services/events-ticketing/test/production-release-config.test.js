// The production release files (deploy/production/events) run through the same
// preflight the real container runs. Secrets are stand-ins; the point is that the
// COMMITTED configuration is complete, staged correctly and cannot sell on a
// placeholder.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { productionPreflight } from "../src/production-preflight.js";

const dir = new URL("../../../deploy/production/events/", import.meta.url);
/** The files are flat `KEY: "value"` YAML; read them without a YAML dependency. */
function envFile(name) {
  const out = {};
  for (const line of readFileSync(new URL(name, dir), "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+):\s*"(.*)"\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
const pem = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" });
const P1_SECRETS = {
  PGPASSWORD: "stand-in", EVENTS_TICKET_SIGNING_KEY: pem,
  EVENTS_MAIL_INTERNAL_TOKEN: "x".repeat(32), EVENTS_CONTACT_ASSERTION_TOKEN: "y".repeat(32),
  EVENTS_GUEST_CHECKOUT_TOKEN: "g".repeat(32),
};
const L_SECRETS = { STRIPE_SECRET_KEY: "sk_live_stand_in", STRIPE_WEBHOOK_SECRET: "whsec_stand_in" };
const failed = (r) => r.checks.filter((c) => !c.ok).map((c) => c.name).sort();

for (const [service, file] of [["API", "api.dark.env.yaml"], ["worker", "worker.dark.env.yaml"]]) {
  describe(`production release configuration: ${service}`, () => {
    const dark = { NODE_ENV: "production", ...envFile(file), ...P1_SECRETS };

    it("P1 (dark) is runnable and deliberately NOT sale-ready", () => {
      const r = productionPreflight(dark);
      assert.equal(r.runnable, true, JSON.stringify(failed(r)));
      assert.deepEqual(failed(r), [
        "Stripe webhooks are verified",
        "payments use a live Stripe key",
        "the door can be prepared (production scanner timing)",
        "the minimum card amount is set explicitly",
      ].sort());
    });

    it("L as committed (the owner's recorded decisions) is sale-ready", () => {
      const r = productionPreflight({ ...dark, ...envFile("live.env.yaml"), ...L_SECRETS });
      assert.deepEqual(failed(r), []);
      assert.equal(r.saleReady, true);
    });

    it("a placeholder in place of a decision can never sell", () => {
      const r = productionPreflight({ ...dark, ...envFile("live.env.yaml"), ...L_SECRETS,
        EVENTS_SCANNER_CHECKOUT_WINDOW_SECONDS: "DECISION_REQUIRED", EVENTS_PAYMENT_MINIMUM_PENCE: "DECISION_REQUIRED" });
      assert.equal(r.saleReady, false);
      assert.deepEqual(failed(r), [
        "the door can be prepared (production scanner timing)",
        "the minimum card amount is set explicitly",
      ].sort());
    });

    it("records the owner's timing decision exactly (30 min / 6 h / 2 h)", () => {
      const live = envFile("live.env.yaml");
      assert.equal(live.EVENTS_SCANNER_CHECKOUT_WINDOW_SECONDS, "1800");
      assert.equal(live.EVENTS_SCANNER_EARLIEST_PREPARATION_SECONDS_BEFORE_START, "21600");
      assert.equal(live.EVENTS_SCANNER_PACK_GRACE_AFTER_END_SECONDS, "7200");
    });
  });
}

describe("production release configuration: website", () => {
  it("adds the Events settings without opening sales or any development seam", () => {
    const web = envFile("web.events.env.yaml");
    assert.equal(web.EVENTS_SURFACE_ENABLED, undefined, "opening sales is its own step (bundle C)");
    assert.equal(web.EVENTS_PREVIEW_ENABLED, undefined);
    assert.deepEqual(Object.keys(web).filter((k) => k.includes("_DEV_")), []);
    assert.equal(web.EVENTS_STAFF_ADMIN, "session");
    assert.equal(web.EVENTS_EVENT_STAFF_AUTH, "session");
    assert.match(web.EVENTS_API_BASE_URL, /^https:\/\//);
  });
});
