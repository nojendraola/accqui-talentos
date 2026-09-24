// The production preflight: names what a real sale still needs, never a value.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { productionPreflight } from "../src/production-preflight.js";

const pem = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" });
const SECRETS = {
  STRIPE_SECRET_KEY: "sk_live_THIS_VALUE_MUST_NEVER_APPEAR_0001",
  STRIPE_WEBHOOK_SECRET: "whsec_THIS_VALUE_MUST_NEVER_APPEAR_0002",
  EVENTS_MAIL_INTERNAL_TOKEN: "mail-token-THIS_VALUE_MUST_NEVER_APPEAR-0003",
  EVENTS_CONTACT_ASSERTION_TOKEN: "contact-token-THIS_VALUE_MUST_NEVER_APPEAR-0004",
  EVENTS_TICKET_SIGNING_KEY: pem,
  DATABASE_URL: "postgresql://events_api:THIS_VALUE_MUST_NEVER_APPEAR_0005@/events_prod",
};
const SALE_READY = {
  NODE_ENV: "production",
  ...SECRETS,
  EVENTS_REWARDS_API_BASE_URL: "https://rewards.example.invalid",
  EVENTS_REWARDS_SERVICE_AUDIENCE: "https://rewards.example.invalid",
  EVENTS_TICKET_ISSUANCE: "true",
  EVENTS_TICKET_TRUST_DOMAIN: "PRODUCTION",
  EVENTS_ALLOW_LIVE_STRIPE_KEY: "true",
  EVENTS_PAYMENT_MINIMUM_PENCE: "100",
  EVENTS_WEBSITE_BASE_URL: "https://accqui.com",
  EVENTS_MAIL_TRANSPORT: "website",
  EVENTS_MAIL_ENDPOINT: "https://accqui.com/api/internal/events-ticket-delivery",
  EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS: "86400",
  EVENTS_SCANNER_TIMING: "production",
  EVENTS_SCANNER_CHECKOUT_WINDOW_SECONDS: "1",
  EVENTS_SCANNER_EARLIEST_PREPARATION_SECONDS_BEFORE_START: "1",
  EVENTS_SCANNER_PACK_GRACE_AFTER_END_SECONDS: "1",
  EVENTS_RUNTIME_KIND: "api",
};
const failed = (report) => report.checks.filter((c) => !c.ok).map((c) => c.name);

describe("production preflight", () => {
  it("passes a complete production configuration", () => {
    const report = productionPreflight(SALE_READY);
    assert.deepEqual(failed(report), []);
    assert.equal(report.saleReady, true);
  });

  it("never prints a secret value, even when everything fails", () => {
    const broken = { ...SECRETS, NODE_ENV: "production", STRIPE_SECRET_KEY: "sk_test_THIS_VALUE_MUST_NEVER_APPEAR_0001",
      EVENTS_TICKET_ISSUANCE: "true", EVENTS_TICKET_TRUST_DOMAIN: "PRODUCTION", EVENTS_MAIL_TRANSPORT: "website",
      EVENTS_MAIL_ENDPOINT: "http://THIS_VALUE_MUST_NEVER_APPEAR_0006/x" };
    for (const env of [SALE_READY, broken]) {
      const text = JSON.stringify(productionPreflight(env));
      assert.doesNotMatch(text, /THIS_VALUE_MUST_NEVER_APPEAR/);
      assert.doesNotMatch(text, /BEGIN PRIVATE KEY/);
    }
  });

  it("is runnable but not sale-ready for the dark stage (no Stripe, no timing yet)", () => {
    const dark = { ...SALE_READY };
    for (const k of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "EVENTS_ALLOW_LIVE_STRIPE_KEY", "EVENTS_SCANNER_TIMING"]) delete dark[k];
    const report = productionPreflight(dark);
    assert.equal(report.runnable, true);
    assert.equal(report.saleReady, false);
    assert.deepEqual(failed(report).sort(), [
      "Stripe webhooks are verified",
      "payments use a live Stripe key",
      "the door can be prepared (production scanner timing)",
    ].sort());
  });

  it("allows complete guest secrets on a dark API candidate and requires them only when the API is enabled", () => {
    const configuredDark = { ...SALE_READY, EVENTS_GUEST_CHECKOUT_ENABLED: "false",
      EVENTS_GUEST_WEBSITE_TOKEN: "w".repeat(32), EVENTS_GUEST_ACCESS_SECRET: "a".repeat(48) };
    assert.equal(productionPreflight(configuredDark).runnable, true);
    const enabledApi = { ...configuredDark, EVENTS_GUEST_CHECKOUT_ENABLED: "true" };
    assert.equal(productionPreflight(enabledApi).runnable, true);
    assert.equal(productionPreflight({ ...enabledApi, EVENTS_GUEST_ACCESS_SECRET: undefined }).runnable, false);
    const worker = { ...SALE_READY, EVENTS_RUNTIME_KIND: "worker", EVENTS_GUEST_CHECKOUT_ENABLED: "true" };
    assert.equal(productionPreflight(worker).runnable, true);
  });

  it("names every sale gap on a staging-shaped configuration", () => {
    const staging = { ...SALE_READY, STRIPE_SECRET_KEY: "sk_test_x", EVENTS_ALLOW_LIVE_STRIPE_KEY: undefined,
      EVENTS_TICKET_TRUST_DOMAIN: undefined, EVENTS_SCANNER_TIMING: "staging", EVENTS_PAYMENT_MINIMUM_PENCE: undefined,
      EVENTS_MAIL_TRANSPORT: undefined, EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS: undefined };
    const names = failed(productionPreflight(staging));
    for (const expected of [
      "payments use a live Stripe key",
      "tickets are signed in the PRODUCTION trust domain",
      "the door can be prepared (production scanner timing)",
      "the minimum card amount is set explicitly",
      "ticket email is delivered through the website",
      "an unknown email outcome is retried within the provider's window",
    ]) assert.ok(names.includes(expected), expected);
  });

  it("is not even runnable with a development seam or a static Rewards token", () => {
    for (const extra of [{ EVENTS_DEV_PAYMENTS: "true" }, { EVENTS_REWARDS_SERVICE_TOKEN: "t" }, { STRIPE_API_BASE: "http://x" }]) {
      assert.equal(productionPreflight({ ...SALE_READY, ...extra }).runnable, false, JSON.stringify(Object.keys(extra)));
    }
    assert.equal(productionPreflight({ ...SALE_READY, NODE_ENV: "development" }).runnable, false);
  });

  it("refuses a live key without the explicit live flag", () => {
    const report = productionPreflight({ ...SALE_READY, EVENTS_ALLOW_LIVE_STRIPE_KEY: undefined });
    assert.ok(failed(report).includes("payments use a live Stripe key"));
  });
});
