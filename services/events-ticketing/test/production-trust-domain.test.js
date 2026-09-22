// The PRODUCTION trust domain: what the production site needs to sell a ticket
// a production-built scanner will accept.
//
// Before migration 016 the service could only sign DEVELOPMENT tickets, the
// database only stored DEVELOPMENT rows, and a production scanner (correctly)
// refuses DEVELOPMENT. So nothing sold on the production site could get
// anyone through the door.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import pg from "pg";
import { EventsRepository } from "../src/repository.js";
import { OrdersRepository } from "../src/orders.js";
import { PaymentsRepository } from "../src/payments.js";
import { TicketsRepository } from "../src/tickets.js";
import {
  createTicketSigner, parseCredential, resolveTicketSigner, verifyCredential,
} from "../src/ticket-credentials.js";
import { createDevelopmentPaymentProvider, createStripeClient } from "../src/stripe.js";
import { createDevelopmentRewardsAdapter, resolveRewardsAdapter } from "../src/rewards-adapter.js";
import { resolveScanningTiming } from "../src/scanning.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const STAFF = { kind: "STAFF", ref: "dev:tester", scope: "accqui", source: "development" };
const SECRET = "whsec_test_secret";
const pem = () => generateKeyPairSync("ec", { namedCurve: "P-256" })
  .privateKey.export({ type: "pkcs8", format: "pem" });
const hosted = (extra = {}) => ({
  NODE_ENV: "production", EVENTS_TICKET_ISSUANCE: "true", EVENTS_TICKET_SIGNING_KEY: pem(), ...extra });

describe("selecting the PRODUCTION trust domain", () => {
  it("signs ACQT1.PRD credentials with a prd- key id when a production deployment asks", () => {
    const signer = resolveTicketSigner(hosted({ EVENTS_TICKET_TRUST_DOMAIN: "PRODUCTION" }));
    assert.equal(signer.kind, "production");
    assert.equal(signer.trustDomain, "PRODUCTION");
    assert.match(signer.keyId, /^prd-[0-9a-f]{16}$/);
    const ticketId = randomUUID(); const eventId = randomUUID();
    const credential = signer.sign({ ticketId, eventId });
    assert.equal(parseCredential(credential).trustDomain, "PRODUCTION");
    const keys = new Map([[signer.keyId, { trustDomain: "PRODUCTION", publicJwk: signer.publicJwk }]]);
    assert.equal(verifyCredential(credential, { trustDomain: "PRODUCTION", keys, expectedEventId: eventId }).ok, true);
    // And a DEVELOPMENT (staging) verifier refuses it: the line holds both ways.
    assert.equal(verifyCredential(credential, { trustDomain: "DEVELOPMENT", keys, expectedEventId: eventId }).reason,
      "untrusted_trust_domain");
  });

  it("keeps staging exactly as it was when the setting is absent", () => {
    for (const value of [undefined, "", "DEVELOPMENT"]) {
      const signer = resolveTicketSigner(hosted({ EVENTS_TICKET_TRUST_DOMAIN: value }));
      assert.equal(signer.trustDomain, "DEVELOPMENT");
      assert.equal(signer.kind, "staging");
    }
  });

  it("refuses PRODUCTION outside a production deployment", () => {
    assert.throws(() => resolveTicketSigner(hosted({ NODE_ENV: "development", EVENTS_TICKET_TRUST_DOMAIN: "PRODUCTION" })),
      (e) => e.code === "production_domain_refused");
  });

  it("refuses near-miss spellings instead of guessing", () => {
    for (const value of ["production", "PROD", "PRODUCTION ", "PRD"]) {
      assert.throws(() => resolveTicketSigner(hosted({ EVENTS_TICKET_TRUST_DOMAIN: value })),
        (e) => e.code === "unknown_trust_domain", JSON.stringify(value));
    }
  });

  it("refuses PRODUCTION requested without issuance switched on", () => {
    assert.throws(() => resolveTicketSigner({ NODE_ENV: "production", EVENTS_TICKET_TRUST_DOMAIN: "PRODUCTION" }),
      (e) => e.code === "signing_key_not_enabled");
  });
});

describe("production hardening", () => {
  it("treats a restricted live Stripe key as live", () => {
    assert.throws(() => createStripeClient({ secretKey: "rk_live_x" }), /LIVE Stripe key/);
    assert.throws(() => createStripeClient({ secretKey: "sk_live_x" }), /LIVE Stripe key/);
    assert.ok(createStripeClient({ secretKey: "rk_live_x", allowLiveKey: true }));
  });

  it("refuses static Rewards tokens, and requires the service's own identity, in production", () => {
    const base = { NODE_ENV: "production", EVENTS_REWARDS_API_BASE_URL: "https://rewards.example.invalid" };
    assert.throws(() => resolveRewardsAdapter(base), /EVENTS_REWARDS_SERVICE_AUDIENCE is required/);
    const audience = { ...base, EVENTS_REWARDS_SERVICE_AUDIENCE: "https://rewards.example.invalid" };
    assert.ok(resolveRewardsAdapter(audience));
    assert.throws(() => resolveRewardsAdapter({ ...audience, EVENTS_REWARDS_SERVICE_TOKEN: "static" }), /must not be set/);
    assert.throws(() => resolveRewardsAdapter({ ...audience, EVENTS_REWARDS_MEMBER_TOKEN: "static" }), /must not be set/);
  });

  it("accepts production scanner timing only with every value set, and only in production", () => {
    const values = {
      EVENTS_SCANNER_CHECKOUT_WINDOW_SECONDS: "300",
      EVENTS_SCANNER_EARLIEST_PREPARATION_SECONDS_BEFORE_START: "900",
      EVENTS_SCANNER_PACK_GRACE_AFTER_END_SECONDS: "3600",
    };
    const timing = resolveScanningTiming({ NODE_ENV: "production", EVENTS_SCANNER_TIMING: "production", ...values });
    assert.equal(timing.kind, "production");
    assert.equal(timing.checkoutWindowSeconds, 300);
    assert.throws(() => resolveScanningTiming({ NODE_ENV: "production", EVENTS_SCANNER_TIMING: "production" }),
      /must be set to a whole number of seconds/);
    assert.throws(() => resolveScanningTiming({ NODE_ENV: "development", EVENTS_SCANNER_TIMING: "production", ...values }),
      /only accepted by a NODE_ENV=production deployment/);
    // Still no timing at all unless it is asked for.
    assert.equal(resolveScanningTiming({ NODE_ENV: "production" }), null);
  });
});

describe("PRODUCTION tickets in the database", { skip: !DATABASE_URL && "TEST_DATABASE_URL is not set" }, () => {
  let pool; let repo; let orders; let payments; let tickets; let signer;

  before(async () => {
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10 });
    repo = new EventsRepository(pool);
    const rewards = createDevelopmentRewardsAdapter({
      NODE_ENV: "test", EVENTS_DEV_REWARDS_ADAPTER: "true", EVENTS_DEV_REWARDS_SEED_POINTS: "2470" });
    orders = new OrdersRepository(pool, rewards, { NODE_ENV: "test" });
    const provider = createDevelopmentPaymentProvider({ NODE_ENV: "test", EVENTS_DEV_PAYMENTS: "true" });
    signer = createTicketSigner(pem(), { trustDomain: "PRODUCTION", kind: "production" });
    tickets = new TicketsRepository(pool, { signer, rewards, env: { NODE_ENV: "test" } });
    payments = new PaymentsRepository(pool, {
      provider, webhookSecret: SECRET, orders, rewards, tickets, env: { NODE_ENV: "test" } });
  });
  after(async () => { await pool.end(); });

  function signedEvent(type, intentId, extra = {}) {
    const body = { id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`, type,
      created: Math.floor(Date.now() / 1000), data: { object: { id: intentId, ...extra } } };
    const raw = Buffer.from(JSON.stringify(body));
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", SECRET).update(Buffer.concat([Buffer.from(`${t}.`), raw])).digest("hex");
    return { rawBody: raw, signatureHeader: `t=${t},v1=${v1}` };
  }

  it("issues, stores and publishes keys for PRODUCTION tickets, marked as real tickets", async () => {
    const member = `dev:prd-holder-${randomUUID()}`;
    const created = await repo.createEvent(STAFF, {
      title: "Production Domain Event", description: "A test event.",
      venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
      startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
      timezone: "Europe/London", entryConditions: [],
      regularPence: 1200, minimumPence: 1000, allocation: 50,
    }, { requestId: "t" });
    await repo.transition(STAFF, created.id, "PUBLISHED", { requestId: "t" });
    const event = await repo.getForStaff(created.id);
    const { order } = await orders.reserve({
      memberRef: member, eventId: event.id, quantity: 2, requestedPoints: 0, pricingVersion: event.pricingVersion,
      idempotencyKey: `prd-${randomUUID()}`, requestId: "t", deliveryEmail: "prd@example.test" });
    const intent = await payments.createIntent({ orderId: order.id, memberRef: member, requestId: "t" });
    await payments.handleWebhook(signedEvent("payment_intent.succeeded", intent.paymentIntentId,
      { amount_received: order.payablePence }));
    await payments.drainOutbox({ orderId: order.id });
    await payments.drainOutbox({ orderId: order.id });

    const view = await tickets.getForOrder(order.id, member);
    assert.equal(view.tickets.length, 2);
    assert.equal(tickets.trustDomain, "PRODUCTION");
    const keys = new Map((await tickets.verificationKeys()).map((k) => [k.keyId, k]));
    assert.ok(keys.has(signer.keyId));
    for (const t of view.tickets) {
      assert.equal(t.trustDomain, "PRODUCTION");
      assert.equal(t.validForEntry, true);
      assert.doesNotMatch(t.label, /TEST|NOT VALID/);
      assert.match(t.credential, /^ACQT1\.PRD\.prd-/);
      assert.equal(verifyCredential(t.credential, { trustDomain: "PRODUCTION", keys, expectedEventId: event.id }).ok, true);
    }
  });

  it("refuses a key or ticket whose two statements of its domain disagree", async () => {
    const other = createTicketSigner(pem(), { trustDomain: "PRODUCTION", kind: "production" });
    const jwk = JSON.stringify(other.publicJwk);
    // A prd- key filed under DEVELOPMENT, and a dev- key filed under PRODUCTION.
    await assert.rejects(pool.query(`insert into ticketing.ticket_signing_keys (key_id, trust_domain, algorithm, public_key_jwk)
      values ($1, 'DEVELOPMENT', 'ES256', $2)`, [other.keyId, jwk]), (e) => e.code === "23514");
    await assert.rejects(pool.query(`insert into ticketing.ticket_signing_keys (key_id, trust_domain, algorithm, public_key_jwk)
      values ($1, 'PRODUCTION', 'ES256', $2)`, [other.keyId.replace(/^prd-/, "dev-"), jwk]), (e) => e.code === "23514");
    // A domain nobody defined.
    await assert.rejects(pool.query(`insert into ticketing.ticket_signing_keys (key_id, trust_domain, algorithm, public_key_jwk)
      values ($1, 'STAGING', 'ES256', $2)`, [other.keyId, jwk]), (e) => e.code === "23514");
  });
});
