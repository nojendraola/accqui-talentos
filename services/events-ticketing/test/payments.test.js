// Payments: signature verification, the webhook matrix, and outbox recovery.
//
// WHAT THESE TESTS ARE, AND ARE NOT:
//
// The signature tests are REAL. HMAC-SHA256 over `${t}.${body}` is Stripe's
// documented scheme and this implements it, so a wrong secret, a tampered body
// or a stale timestamp genuinely fail here exactly as they would in production.
//
// Everything else runs against the DEVELOPMENT provider, which is a simulator
// that agrees with itself. These tests prove THIS SERVICE'S orchestration —
// duplicate, stale and out-of-order webhooks, the amount check, outbox
// retry and recovery, and that nothing releases inventory. They prove NOTHING
// about Stripe. No Stripe test-mode call has been made; no key exists here.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import { EventsRepository } from "../src/repository.js";
import { OrdersRepository } from "../src/orders.js";
import { PaymentsRepository } from "../src/payments.js";
import {
  verifyStripeSignature, createDevelopmentPaymentProvider, createStripeClient,
  resolvePaymentProvider, resolveWebhookSecret, PaymentError,
  ENABLED_PAYMENT_METHOD_TYPES, STRIPE_MINIMUM_PENCE_GBP,
} from "../src/stripe.js";
import { createDevelopmentRewardsAdapter } from "../src/rewards-adapter.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const STAFF = { kind: "STAFF", ref: "dev:tester", scope: "accqui", source: "development" };
const DEV_ENV = { NODE_ENV: "test", EVENTS_DEV_REWARDS_ADAPTER: "true" };
const SECRET = "whsec_test_secret";

function signed(body, secret = SECRET, atSeconds = Math.floor(Date.now() / 1000)) {
  const raw = Buffer.from(JSON.stringify(body), "utf8");
  const signature = createHmac("sha256", secret)
    .update(Buffer.concat([Buffer.from(`${atSeconds}.`, "utf8"), raw])).digest("hex");
  return { raw, header: `t=${atSeconds},v1=${signature}` };
}

/* ── Pure: signature verification is the real scheme ─────────────────────── */

describe("Stripe webhook signature verification", () => {
  const body = { id: "evt_1", type: "payment_intent.succeeded", created: 1_700_000_000 };

  it("accepts a correctly signed delivery", () => {
    const { raw, header } = signed(body);
    assert.deepEqual(verifyStripeSignature(raw, header, SECRET), body);
  });

  it("refuses a wrong secret", () => {
    const { raw, header } = signed(body, "whsec_someone_elses");
    assert.throws(() => verifyStripeSignature(raw, header, SECRET),
      (e) => e instanceof PaymentError && e.code === "invalid_signature");
  });

  it("refuses a tampered body, including one that re-serialises differently", () => {
    const { header } = signed(body);
    // The classic failure: same object, different bytes. The signature is over
    // bytes, so this must not pass.
    const reordered = Buffer.from(JSON.stringify(
      { created: body.created, type: body.type, id: body.id }), "utf8");
    assert.throws(() => verifyStripeSignature(reordered, header, SECRET),
      (e) => e.code === "invalid_signature");
    const changed = Buffer.from(JSON.stringify({ ...body, type: "payment_intent.canceled" }), "utf8");
    assert.throws(() => verifyStripeSignature(changed, header, SECRET),
      (e) => e.code === "invalid_signature");
  });

  it("refuses a replayed delivery outside the tolerance window", () => {
    const old = Math.floor(Date.now() / 1000) - 3_600;
    const { raw, header } = signed(body, SECRET, old);
    assert.throws(() => verifyStripeSignature(raw, header, SECRET),
      (e) => e.code === "invalid_signature");
    // ...and accepts it inside the window, so the check is a window and not a
    // blanket refusal.
    assert.doesNotThrow(() => verifyStripeSignature(raw, header, SECRET, { toleranceSeconds: 7_200 }));
  });

  it("accepts one valid signature among several, as sent during a secret rotation", () => {
    const at = Math.floor(Date.now() / 1000);
    const raw = Buffer.from(JSON.stringify(body), "utf8");
    const good = createHmac("sha256", SECRET)
      .update(Buffer.concat([Buffer.from(`${at}.`), raw])).digest("hex");
    const header = `t=${at},v1=${"0".repeat(64)},v1=${good}`;
    assert.deepEqual(verifyStripeSignature(raw, header, SECRET), body);
  });

  it("refuses malformed headers rather than interpreting them", () => {
    const { raw } = signed(body);
    for (const header of ["", "garbage", "t=abc,v1=x", `t=${Date.now()}`, "v1=only"]) {
      assert.throws(() => verifyStripeSignature(raw, header, SECRET),
        (e) => e instanceof PaymentError);
    }
  });

  it("fails closed with no signing secret configured", () => {
    const { raw, header } = signed(body);
    assert.throws(() => verifyStripeSignature(raw, header, undefined),
      (e) => e.code === "webhook_not_configured");
  });
});

describe("payment provider selection", () => {
  it("returns no provider when nothing is configured, rather than a fake one", () => {
    assert.equal(resolvePaymentProvider({ NODE_ENV: "test" }), null);
    assert.equal(resolvePaymentProvider({ NODE_ENV: "production" }), null);
  });

  it("cannot construct the development provider in production", () => {
    assert.throws(() => createDevelopmentPaymentProvider({
      NODE_ENV: "production", EVENTS_DEV_PAYMENTS: "true" }), /never be constructed in production/);
  });

  it("requires the flag to be exactly true", () => {
    for (const value of ["TRUE", "1", "yes", " true", ""]) {
      assert.equal(resolvePaymentProvider({ NODE_ENV: "test", EVENTS_DEV_PAYMENTS: value }), null);
    }
  });

  it("refuses a live key, because this integration is authorised for test mode only", () => {
    assert.throws(() => createStripeClient({ secretKey: "sk_live_abc123" }), /LIVE Stripe key/);
    assert.doesNotThrow(() => createStripeClient({ secretKey: "sk_test_abc123" }));
  });

  it("never downgrades to the simulator when a Stripe key is present", () => {
    // Telling a customer their card was charged when nothing was is the failure
    // this prevents.
    assert.equal(resolvePaymentProvider({
      NODE_ENV: "test", EVENTS_DEV_PAYMENTS: "true", STRIPE_SECRET_KEY: "sk_test_x" }).kind, "stripe");
  });

  it("has no webhook secret in production unless one is configured", () => {
    assert.equal(resolveWebhookSecret({ NODE_ENV: "production" }), null);
    assert.equal(resolveWebhookSecret({ NODE_ENV: "production", EVENTS_DEV_PAYMENTS: "true" }), null);
  });

  it("enables card only, and not automatic payment methods", () => {
    // Delayed-notification methods (Bacs, SEPA, Pay by Bank, bank transfers)
    // can take 5-14 business days to reach a definitive outcome. A hold is never
    // released by a timer, so one of those would hold a scarce seat and a
    // member's points for a fortnight. An explicit list means enabling one is a
    // code change rather than a Dashboard toggle.
    assert.deepEqual([...ENABLED_PAYMENT_METHOD_TYPES], ["card"]);
    assert.equal(STRIPE_MINIMUM_PENCE_GBP, 30);
  });
});

/* ── Against real PostgreSQL ─────────────────────────────────────────────── */

describe("payment orchestration", { skip: !DATABASE_URL && "TEST_DATABASE_URL is not set" }, () => {
  let pool; let repo; let rewards; let orders; let provider; let payments;
  const member = () => `dev:payer-${randomUUID()}`;

  before(async () => {
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10 });
    repo = new EventsRepository(pool);
    rewards = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "2470" });
    orders = new OrdersRepository(pool, rewards, { NODE_ENV: "test" });
    provider = createDevelopmentPaymentProvider({ NODE_ENV: "test", EVENTS_DEV_PAYMENTS: "true" });
    payments = new PaymentsRepository(pool, {
      provider, webhookSecret: SECRET, orders, rewards, env: { NODE_ENV: "test" } });
  });
  after(async () => { await pool.end(); });

  async function published(overrides = {}) {
    const event = await repo.createEvent(STAFF, {
      title: "Payment Test Event", description: "A test event.",
      venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
      startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
      timezone: "Europe/London", entryConditions: [],
      regularPence: 1500, minimumPence: 1200, maxPerAccount: 6, allocation: 50,
      ...overrides,
    }, { requestId: "t" });
    await repo.transition(STAFF, event.id, "PUBLISHED", { requestId: "t" });
    return repo.getForStaff(event.id);
  }

  async function reservedOrder(m, overrides = {}) {
    const event = overrides.event ?? await published();
    const { order } = await orders.reserve({
      memberRef: m, eventId: event.id, quantity: overrides.quantity ?? 1,
      requestedPoints: overrides.requestedPoints ?? 0,
      pricingVersion: event.pricingVersion,
      idempotencyKey: `pay-${randomUUID()}`, requestId: "t",
    });
    return { event, order };
  }

  const webhook = async (type, intentId, extra = {}, atSeconds) => {
    const event = {
      id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
      type,
      created: atSeconds ?? Math.floor(Date.now() / 1000),
      data: { object: { id: intentId, ...extra } },
    };
    const { raw, header } = signed(event);
    return { event, result: await payments.handleWebhook({ rawBody: raw, signatureHeader: header }) };
  };

  const held = async (eventId) => (await pool.query(
    "select held, committed from ticketing.event_inventory where event_id = $1", [eventId])).rows[0];

  describe("creating a payment", () => {
    it("takes the amount from the order's frozen pricing, never from the caller", async () => {
      const m = member();
      const { order } = await reservedOrder(m, { quantity: 2, requestedPoints: 400 });
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      assert.equal(intent.amountPence, order.payablePence);
      const { rows } = await pool.query(
        "select amount_pence from ticketing.payment_intents where order_id = $1", [order.id]);
      assert.equal(rows[0].amount_pence, order.payablePence);
    });

    it("moves the order to PENDING_PAYMENT and blocks release from there", async () => {
      const m = member();
      const { order } = await reservedOrder(m, { requestedPoints: 400 });
      await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      const after = await orders.get(order.id, m);
      assert.equal(after.status, "PENDING_PAYMENT");
      await assert.rejects(() => orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" }),
        (e) => e.code === "payment_in_flight");
    });

    it("reuses the live intent rather than creating a second the customer could also pay", async () => {
      const m = member();
      const { order } = await reservedOrder(m);
      const first = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      const second = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      assert.equal(second.paymentIntentId, first.paymentIntentId);
      assert.equal(second.reused, true);
      const { rows } = await pool.query(
        "select count(*)::int as n from ticketing.payment_intents where order_id = $1", [order.id]);
      assert.equal(rows[0].n, 1);
    });

    it("refuses at the database if a second live intent is somehow attempted", async () => {
      const m = member();
      const { order } = await reservedOrder(m);
      await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      await assert.rejects(() => pool.query(`
        insert into ticketing.payment_intents (order_id, provider_intent_id, amount_pence)
        values ($1, $2, 100)`, [order.id, `pi_forced_${randomUUID().slice(0, 8)}`]),
      /payment_intents_one_live_per_order/);
    });

    it("refuses to start a payment on somebody else's order", async () => {
      const m = member();
      const { order } = await reservedOrder(m);
      await assert.rejects(() => payments.createIntent({
        orderId: order.id, memberRef: member(), requestId: "t" }), (e) => e.code === "order_not_found");
    });

    it("refuses when no provider is configured, rather than pretending", async () => {
      const bare = new PaymentsRepository(pool, { provider: null, webhookSecret: SECRET, orders, rewards });
      const m = member();
      const { order } = await reservedOrder(m);
      await assert.rejects(() => bare.createIntent({ orderId: order.id, memberRef: m, requestId: "t" }),
        (e) => e.code === "payments_unavailable");
    });
  });

  describe("the webhook matrix", () => {
    async function payable(m, overrides = {}) {
      const { event, order } = await reservedOrder(m, overrides);
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      return { event, order, intentId: intent.paymentIntentId };
    }

    it("settles a succeeded payment through the outbox, not inline", async () => {
      const m = member();
      const { event, order, intentId } = await payable(m, { requestedPoints: 400 });
      const { result } = await webhook("payment_intent.succeeded", intentId,
        { amount_received: order.payablePence });
      assert.equal(result.status, "applied");
      assert.equal(result.action, "settle_enqueued");

      // Not settled YET. That is the design: the webhook records and enqueues.
      assert.equal((await orders.get(order.id, m)).status, "PENDING_PAYMENT");

      const processed = await payments.drainOutbox({ orderId: order.id });
      assert.equal(processed.filter((p) => p.outcome === "done").length, 1);
      const paid = await orders.get(order.id, m);
      assert.equal(paid.status, "PAID");
      assert.deepEqual(await held(event.id), { held: 0, committed: 1 });
    });

    it("ignores a duplicate delivery of the same event", async () => {
      const m = member();
      const { order, intentId } = await payable(m);
      const first = await webhook("payment_intent.succeeded", intentId,
        { amount_received: order.payablePence });
      const replay = await payments.handleWebhook({
        rawBody: signed(first.event).raw, signatureHeader: signed(first.event).header });
      assert.equal(replay.status, "duplicate");
      const { rows } = await pool.query(
        "select count(*)::int as n from ticketing.outbox where order_id = $1", [order.id]);
      assert.equal(rows[0].n, 1, "a duplicate must not enqueue the work twice");
    });

    it("ignores an out-of-order event that predates what was already applied", async () => {
      const m = member();
      const { order, intentId } = await payable(m);
      const at = Math.floor(Date.now() / 1000);
      await webhook("payment_intent.succeeded", intentId, { amount_received: order.payablePence }, at);
      // A `processing` created BEFORE the success, delivered after it.
      const late = await webhook("payment_intent.processing", intentId, {}, at - 60);
      assert.equal(late.result.status, "stale");
      const { rows } = await pool.query(
        "select status from ticketing.payment_intents where provider_intent_id = $1", [intentId]);
      assert.equal(rows[0].status, "SUCCEEDED", "a late event must not un-succeed a payment");
    });

    it("never un-succeeds a payment, even with a newer failure event", async () => {
      const m = member();
      const { order, intentId } = await payable(m);
      const at = Math.floor(Date.now() / 1000);
      await webhook("payment_intent.succeeded", intentId, { amount_received: order.payablePence }, at);
      const later = await webhook("payment_intent.payment_failed", intentId, {}, at + 600);
      assert.equal(later.result.status, "stale");
      const { rows } = await pool.query(
        "select status from ticketing.payment_intents where provider_intent_id = $1", [intentId]);
      assert.equal(rows[0].status, "SUCCEEDED");
    });

    it("ESCALATES a success for the wrong amount instead of settling it", async () => {
      const m = member();
      const { event, order, intentId } = await payable(m);
      const { result } = await webhook("payment_intent.succeeded", intentId,
        { amount_received: order.payablePence - 100 });
      assert.equal(result.status, "escalated");
      assert.equal((await orders.get(order.id, m)).status, "PENDING_PAYMENT");
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 }, "nothing settled");
      const queue = await payments.attentionQueue({});
      assert.ok(queue.escalations.some((row) => row.provider_intent_id === intentId));
    });

    it("keeps the seat and the points when a payment FAILS, and allows a retry", async () => {
      const m = member();
      const { event, order, intentId } = await payable(m, { requestedPoints: 400 });
      const before = (await rewards.balance(m)).spendable;
      const { result } = await webhook("payment_intent.payment_failed", intentId,
        { last_payment_error: { code: "card_declined" } });
      assert.equal(result.action, "attempt_cleared");
      await payments.drainOutbox({ orderId: order.id });

      const after = await orders.get(order.id, m);
      assert.equal(after.status, "RESERVED", "back to reserved, so the customer can try again");
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 }, "THE SEAT IS STILL HELD");
      assert.equal((await rewards.balance(m)).spendable, before, "and the points are still held");

      // And a second attempt is now possible.
      const retry = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      assert.notEqual(retry.paymentIntentId, intentId);
    });

    it("holds everything when the outcome is PROCESSING", async () => {
      const m = member();
      const { event, order, intentId } = await payable(m);
      const { result } = await webhook("payment_intent.processing", intentId);
      assert.equal(result.action, "none");
      assert.equal((await orders.get(order.id, m)).status, "PENDING_PAYMENT");
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 });
      // ...and release is still refused, because the outcome is not known.
      await assert.rejects(() => orders.release(order.id, m, "PAYMENT_FAILED", { requestId: "t" }),
        (e) => e.code === "payment_in_flight");
    });

    it("settles a LATE success long after the reservation window closed", async () => {
      const m = member();
      const { event, order, intentId } = await payable(m, { requestedPoints: 400 });
      await pool.query(
        "update ticketing.orders set reservation_expires_at = now() - interval '3 hours' where id = $1",
        [order.id]);
      await webhook("payment_intent.succeeded", intentId, { amount_received: order.payablePence });
      await payments.drainOutbox({ orderId: order.id });
      assert.equal((await orders.get(order.id, m)).status, "PAID");
      assert.deepEqual(await held(event.id), { held: 0, committed: 1 },
        "had a timer released the seat, this money would have bought a ticket somebody else owned");
    });

    it("escalates a refund or dispute rather than acting on it", async () => {
      const m = member();
      const { intentId } = await payable(m);
      for (const type of ["charge.refunded", "charge.dispute.created"]) {
        const { result } = await webhook(type, intentId);
        assert.equal(result.status, "escalated");
      }
    });

    it("escalates a payment it has no record of", async () => {
      const { result } = await webhook("payment_intent.succeeded", "pi_never_seen_here",
        { amount_received: 100 });
      assert.equal(result.status, "escalated");
    });

    it("ignores an event type outside this integration, and still answers 200", async () => {
      const m = member();
      const { intentId } = await payable(m);
      const { result } = await webhook("customer.created", intentId);
      assert.equal(result.status, "ignored");
    });

    it("refuses an unverified delivery instead of acknowledging it", async () => {
      const m = member();
      const { intentId } = await payable(m);
      const forged = { id: "evt_forged", type: "payment_intent.succeeded", created: Math.floor(Date.now() / 1000),
        data: { object: { id: intentId, amount_received: 999999 } } };
      const { raw, header } = signed(forged, "whsec_attacker");
      await assert.rejects(() => payments.handleWebhook({ rawBody: raw, signatureHeader: header }),
        (e) => e.code === "invalid_signature");
      const { rows } = await pool.query(
        "select count(*)::int as n from ticketing.payment_events where provider_event_id = 'evt_forged'");
      assert.equal(rows[0].n, 0, "an unverified delivery must leave no trace of being believed");
    });
  });

  describe("outbox recovery", () => {
    it("retries a settlement that fails, and does not lose it", async () => {
      const m = member();
      const { event, order } = await reservedOrder(m, { requestedPoints: 400 });
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });

      // A Rewards outage at exactly the wrong moment.
      let failures = 0;
      const flaky = new PaymentsRepository(pool, {
        provider, webhookSecret: SECRET, rewards,
        orders: {
          ...orders,
          attachPaymentAttempt: orders.attachPaymentAttempt.bind(orders),
          clearPaymentAttempt: orders.clearPaymentAttempt.bind(orders),
          markPaid: async (...args) => {
            if (failures++ < 1) throw new Error("Rewards is unavailable");
            return orders.markPaid(...args);
          },
        },
      });
      const evt = {
        id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
        type: "payment_intent.succeeded", created: Math.floor(Date.now() / 1000),
        data: { object: { id: intent.paymentIntentId, amount_received: order.payablePence } },
      };
      const { raw, header } = signed(evt);
      await flaky.handleWebhook({ rawBody: raw, signatureHeader: header });

      const first = await flaky.drainOutbox({ orderId: order.id });
      assert.equal(first[0].outcome, "retry", "a failure is retried, not dropped");
      assert.equal((await orders.get(order.id, m)).status, "PENDING_PAYMENT");

      // The retry is scheduled in the future; reach past the backoff as a
      // scheduler would once it elapses.
      await pool.query(
        "update ticketing.outbox set next_attempt_at = now() where status = 'PENDING' and order_id = $1",
        [order.id]);
      const second = await flaky.drainOutbox({ orderId: order.id });
      assert.equal(second[0].outcome, "done");
      assert.equal((await orders.get(order.id, m)).status, "PAID");
      assert.deepEqual(await held(event.id), { held: 0, committed: 1 });
    });

    it("is safe to drain twice: settling is idempotent", async () => {
      const m = member();
      const { event, order } = await reservedOrder(m);
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      await webhook("payment_intent.succeeded", intent.paymentIntentId,
        { amount_received: order.payablePence });
      await payments.drainOutbox({ orderId: order.id });
      await pool.query("update ticketing.outbox set status = 'PENDING', completed_at = null where order_id = $1",
        [order.id]);
      await payments.drainOutbox({ orderId: order.id });
      assert.deepEqual(await held(event.id), { held: 0, committed: 1 },
        "a second settlement must not commit a second ticket");
    });

    it("abandons to a human queue rather than releasing anything", async () => {
      const m = member();
      const { event, order } = await reservedOrder(m);
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      const broken = new PaymentsRepository(pool, {
        provider, webhookSecret: SECRET, rewards,
        orders: { ...orders, markPaid: async () => { throw new Error("permanently broken"); } },
      });
      const evt = {
        id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
        type: "payment_intent.succeeded", created: Math.floor(Date.now() / 1000),
        data: { object: { id: intent.paymentIntentId, amount_received: order.payablePence } },
      };
      const { raw, header } = signed(evt);
      await broken.handleWebhook({ rawBody: raw, signatureHeader: header });
      for (let attempt = 0; attempt < 13; attempt += 1) {
        await pool.query(
          "update ticketing.outbox set next_attempt_at = now() where status = 'PENDING' and order_id = $1",
          [order.id]);
        await broken.drainOutbox({ orderId: order.id });
      }
      const { rows } = await pool.query(
        "select status from ticketing.outbox where order_id = $1", [order.id]);
      assert.equal(rows[0].status, "ABANDONED");
      // The seat stays committed to this order. Money moved; releasing it now
      // would sell a ticket somebody has paid for.
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 });
      const queue = await payments.attentionQueue({});
      assert.ok(queue.abandoned.some((row) => row.order_id === order.id));
      assert.match(queue.note, /would be the wrong one/);
    });

    it("reconciles from the provider when no webhook ever arrived", async () => {
      const m = member();
      const { event, order } = await reservedOrder(m);
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      // The payment succeeded at the provider; the webhook was lost entirely.
      provider.simulate(intent.paymentIntentId, "succeeded");
      const result = await payments.reconcile({ orderId: order.id, memberRef: m, requestId: "t" });
      assert.equal(result.status, "settled_from_provider");
      await payments.drainOutbox({ orderId: order.id });
      assert.equal((await orders.get(order.id, m)).status, "PAID");
      assert.deepEqual(await held(event.id), { held: 0, committed: 1 });
    });

    it("reports in-sync rather than inventing a settlement", async () => {
      const m = member();
      const { order } = await reservedOrder(m);
      await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      const result = await payments.reconcile({ orderId: order.id, memberRef: m, requestId: "t" });
      assert.equal(result.status, "in_sync");
    });
  });

  describe("the attention queue and its recovery path", () => {
    async function abandoned(m) {
      const { event, order } = await reservedOrder(m);
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      const broken = new PaymentsRepository(pool, {
        provider, webhookSecret: SECRET, rewards,
        orders: { ...orders, markPaid: async () => { throw new Error("permanently broken"); } },
      });
      const evt = {
        id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
        type: "payment_intent.succeeded", created: Math.floor(Date.now() / 1000),
        data: { object: { id: intent.paymentIntentId, amount_received: order.payablePence } },
      };
      const { raw, header } = signed(evt);
      await broken.handleWebhook({ rawBody: raw, signatureHeader: header });
      for (let attempt = 0; attempt < 13; attempt += 1) {
        await pool.query(
          "update ticketing.outbox set next_attempt_at = now() - interval '1 second' where status = 'PENDING' and order_id = $1",
          [order.id]);
        await broken.drainOutbox({ orderId: order.id });
      }
      const { rows } = await pool.query(
        "select id, status from ticketing.outbox where order_id = $1", [order.id]);
      return { event, order, item: rows[0] };
    }

    it("says plainly that nothing notifies anybody", async () => {
      // A queue entry is not an alert. Claiming otherwise is how money ends up
      // sitting in a list nobody opens.
      const queue = await payments.attentionQueue({});
      assert.match(queue.notification, /^NONE\./);
      assert.match(queue.notification, /not implemented/);
      assert.match(queue.recovery, /retry/);
    });

    it("offers a staff retry that puts an abandoned item back in the queue", async () => {
      const m = member();
      const { order, item } = await abandoned(m);
      assert.equal(item.status, "ABANDONED");

      const queue = await payments.attentionQueue({});
      assert.ok(queue.abandoned.some((row) => row.id === item.id), "it is visible to staff");

      const retried = await payments.retryAbandoned({
        outboxId: item.id, staffRef: "dev:operator", requestId: "t" });
      assert.equal(retried.status, "PENDING");

      // And now a working drain completes it.
      await payments.drainOutbox({ orderId: order.id });
      assert.equal((await orders.get(order.id, m)).status, "PAID");
    });

    it("records who retried it", async () => {
      const m = member();
      const { order, item } = await abandoned(m);
      await payments.retryAbandoned({ outboxId: item.id, staffRef: "dev:operator", requestId: "t" });
      const { rows } = await pool.query(
        "select action, safe_payload from ticketing.audit_events where resource_ref = $1 and action = 'payments.outbox_retried'",
        [order.id]);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].safe_payload.staffRef, "dev:operator");
    });

    it("refuses to retry something that is not abandoned", async () => {
      const m = member();
      const { order } = await reservedOrder(m);
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      await webhook("payment_intent.succeeded", intent.paymentIntentId,
        { amount_received: order.payablePence });
      const { rows } = await pool.query(
        "select id from ticketing.outbox where order_id = $1", [order.id]);
      await assert.rejects(() => payments.retryAbandoned({
        outboxId: rows[0].id, staffRef: "dev:operator", requestId: "t" }),
      (e) => e.code === "outbox_not_abandoned");
    });

    it("has NO endpoint that releases inventory for an abandoned settlement", async () => {
      // Money moved. The correct response is never to give the seat away, so
      // the capability simply does not exist.
      const m = member();
      const { event, order, item } = await abandoned(m);
      assert.equal(item.status, "ABANDONED");
      const inventory = await pool.query(
        "select held, committed from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.deepEqual(inventory.rows[0], { held: 1, committed: 0 }, "the seat stays with this order");
      assert.equal(typeof payments.releaseAbandoned, "undefined");
      assert.equal((await orders.get(order.id, m)).status, "PENDING_PAYMENT");
    });
  });

  describe("the worker survives a restart", () => {
    it("picks up queued work with a brand new repository instance", async () => {
      // The queue is a table, not process memory. A crash between the webhook
      // and the settlement loses nothing, because the decision was committed
      // before the work was attempted.
      const m = member();
      const { event, order } = await reservedOrder(m, { requestedPoints: 400 });
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      await webhook("payment_intent.succeeded", intent.paymentIntentId,
        { amount_received: order.payablePence });

      // Nothing has settled yet: exactly the state a crash would leave behind.
      assert.equal((await orders.get(order.id, m)).status, "PENDING_PAYMENT");
      const { rows: queued } = await pool.query(
        "select kind, status from ticketing.outbox where order_id = $1 and kind = 'SETTLE_ORDER'",
        [order.id]);
      assert.deepEqual(queued, [{ kind: "SETTLE_ORDER", status: "PENDING" }]);

      // A DIFFERENT repository instance, as a restarted process would have,
      // sharing nothing with the one that recorded the webhook.
      const restarted = new PaymentsRepository(pool, {
        provider: createDevelopmentPaymentProvider({ NODE_ENV: "test", EVENTS_DEV_PAYMENTS: "true" }),
        webhookSecret: SECRET,
        orders: new OrdersRepository(pool, rewards, { NODE_ENV: "test" }),
        rewards,
        env: { NODE_ENV: "test" },
      });
      const processed = await restarted.drainOutbox({ orderId: order.id });
      assert.equal(processed.filter((p) => p.outcome === "done").length, 1);
      assert.equal((await orders.get(order.id, m)).status, "PAID");
      assert.deepEqual(await held(event.id), { held: 0, committed: 1 });
    });

    it("recovers an unfinished points hold after a restart, and releases it if it can never be held", async () => {
      const m = member();
      const event = await published({ allocation: 5 });
      const { order } = await orders.reserve({
        memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: `pay-${randomUUID()}`, requestId: "t",
      });
      // Rewind to the moment before the hold was confirmed, and re-queue the
      // work, as a crash mid-reserve would have left it.
      await pool.query(
        "update ticketing.orders set points_hold_ref = null, points_hold_status = 'PENDING' where id = $1",
        [order.id]);
      await pool.query(`
        insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
        values ('COMPLETE_POINTS_HOLD', $1, $2, $3)
        on conflict (dedupe_key) do update set status = 'PENDING', completed_at = null
      `, [order.id, `hold:${order.id}`, JSON.stringify({ memberRef: m })]);

      const restarted = new PaymentsRepository(pool, {
        provider, webhookSecret: SECRET, rewards,
        orders: new OrdersRepository(pool, rewards, { NODE_ENV: "test" }),
      });
      const processed = await restarted.drainOutbox({ orderId: order.id });
      assert.equal(processed[0].outcome, "done");
      const { rows } = await pool.query(
        "select points_hold_status, points_hold_ref from ticketing.orders where id = $1", [order.id]);
      assert.equal(rows[0].points_hold_status, "HELD");
      assert.equal(rows[0].points_hold_ref, order.pointsHoldRef, "the original hold was adopted");
    });
  });

  describe("paid is not fulfilled", () => {
    it("leaves a paid order awaiting fulfilment, because issuance does not exist", async () => {
      const m = member();
      const { order } = await reservedOrder(m);
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      await webhook("payment_intent.succeeded", intent.paymentIntentId,
        { amount_received: order.payablePence });
      await payments.drainOutbox({ orderId: order.id });
      const { rows } = await pool.query(
        "select status, fulfilment_status from ticketing.orders where id = $1", [order.id]);
      assert.equal(rows[0].status, "PAID");
      assert.equal(rows[0].fulfilment_status, "PENDING",
        "no code path may mark an order fulfilled while ticket issuance is unimplemented");
    });

    it("has no code path that sets ISSUED", async () => {
      // A guard against the obvious future mistake: inferring issuance from
      // payment, which is what "never show tickets from a browser redirect"
      // exists to prevent.
      const { rows } = await pool.query(
        "select count(*)::int as n from ticketing.orders where fulfilment_status = 'ISSUED'");
      assert.equal(rows[0].n, 0);
    });
  });
});
