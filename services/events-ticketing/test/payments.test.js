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
import { createDevelopmentRewardsAdapter, RewardsUnavailableError } from "../src/rewards-adapter.js";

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

  it("a HOSTED deployment with no Stripe key takes no payments, even with the dev flag set", () => {
    // The hosted staging shape: the container pins NODE_ENV=production and
    // STRIPE_SECRET_KEY is absent until test credentials are configured.
    // Selecting the simulator here would be the worst available outcome — the
    // service would issue tickets for payments that never happened, and a
    // staging run would look like a successful purchase journey.
    //
    // The dev flag is set on purpose: copying a local env file into a hosted
    // deployment is exactly how this would happen by accident.
    const hosted = { NODE_ENV: "production", EVENTS_DEV_PAYMENTS: "true" };
    assert.equal(resolvePaymentProvider(hosted), null, "no payment provider");
    assert.equal(resolveWebhookSecret(hosted), null, "and no webhook secret");
    // Both halves matter. A provider with no secret would take payments whose
    // webhooks it could not verify; a secret with no provider would verify
    // deliveries for payments nothing could have taken.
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
      regularPence: 1500, minimumPence: 1200, allocation: 50,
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
      assert.ok(second.clientSecret, "a resumed payment carries the client secret the Payment Element needs");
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

    it("keeps inventory held while a hosted Checkout Session can still accept payment", async () => {
      const m = member();
      const { event, order } = await reservedOrder(m);
      const sessionId = `cs_test_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
      const hostedProvider = {
        kind: "stripe",
        async createCheckoutSession(input) {
          return {
            id: sessionId,
            url: `https://checkout.stripe.com/c/pay/${sessionId}`,
            status: "open",
            paymentStatus: "unpaid",
            paymentIntentId: null,
            expiresAt: input.expiresAt.toISOString(),
            amountPence: input.amountPence,
            currency: input.currency,
          };
        },
        async getCheckoutSession() { throw new Error("not used"); },
        async expireCheckoutSession() { return { id: sessionId, status: "expired" }; },
      };
      const hostedPayments = new PaymentsRepository(pool, {
        provider: hostedProvider, webhookSecret: SECRET, orders, rewards,
        env: { NODE_ENV: "test", EVENTS_WEBSITE_BASE_URL: "https://accqui.example" },
      });

      await hostedPayments.createHostedCheckout({ orderId: order.id, memberRef: m, requestId: "t" });
      await assert.rejects(
        () => orders.clearPaymentAttempt(order.id, m, { requestId: "t" }),
        (error) => error.code === "payment_in_flight");
      await assert.rejects(
        () => hostedPayments.assertCannotSucceed(order.id),
        (error) => error.code === "payment_outcome_uncertain");
      await assert.rejects(
        () => orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" }),
        (error) => error.code === "payment_in_flight");
      await assert.rejects(
        () => pool.query(`update ticketing.orders
             set status = 'RELEASED', payment_attempt_ref = null,
                 released_reason = 'CUSTOMER_CANCELLED', released_at = now()
           where id = $1`, [order.id]),
        /open hosted checkout/);
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 });

      const expiredEvent = {
        id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
        type: "checkout.session.expired",
        created: Math.floor(Date.now() / 1000),
        data: { object: { id: sessionId } },
      };
      const { raw, header } = signed(expiredEvent);
      await hostedPayments.handleWebhook({ rawBody: raw, signatureHeader: header });
      await hostedPayments.drainOutbox({ orderId: order.id });
      const released = await orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" });
      assert.equal(released.status, "RELEASED");
      assert.deepEqual(await held(event.id), { held: 0, committed: 0 });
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

    it("keeps the attempt OPEN after a decline: seat and points held, retry on the SAME intent", async () => {
      // Stripe returns a declined intent to requires_payment_method and lets the
      // same intent be paid (verified in Stripe test mode, 16 Sep 2026). So a
      // decline must not clear the attempt or allow a release.
      const m = member();
      const { event, order, intentId } = await payable(m, { requestedPoints: 400 });
      const before = (await rewards.balance(m)).spendable;
      provider.simulate(intentId, "failed");
      const { result } = await webhook("payment_intent.payment_failed", intentId,
        { last_payment_error: { code: "card_declined" } });
      assert.equal(result.action, "retry_allowed");
      await payments.drainOutbox({ orderId: order.id });

      const after = await orders.get(order.id, m);
      assert.equal(after.status, "PENDING_PAYMENT", "the attempt is still open");
      assert.equal(after.paymentAttemptRef, intentId);
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 }, "THE SEAT IS STILL HELD");
      assert.equal((await rewards.balance(m)).spendable, before, "and the points are still held");
      const { rows } = await pool.query(
        "select status, failure_code from ticketing.payment_intents where provider_intent_id = $1", [intentId]);
      assert.deepEqual(rows[0], { status: "REQUIRES_PAYMENT", failure_code: "card_declined" });

      const retry = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      assert.equal(retry.paymentIntentId, intentId, "the retry reuses the same, still-payable intent");
      assert.equal(retry.reused, true);

      await assert.rejects(() => payments.assertCannotSucceed(order.id), (e) => e.code === "payment_outcome_uncertain",
        "a declined-but-payable intent blocks release");
    });

    it("settles a success that shares its one-second timestamp with the decline before it", async () => {
      const m = member();
      const { event, order, intentId } = await payable(m);
      const at = Math.floor(Date.now() / 1000);
      await webhook("payment_intent.payment_failed", intentId, { last_payment_error: { code: "card_declined" } }, at);
      const { result } = await webhook("payment_intent.succeeded", intentId, { amount_received: order.payablePence }, at);
      assert.equal(result.action, "settle_enqueued", "equal timestamps are not stale");
      await payments.drainOutbox({ orderId: order.id });
      assert.equal((await orders.get(order.id, m)).status, "PAID");
      assert.deepEqual(await held(event.id), { held: 0, committed: 1 });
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

    // Stripe's real shapes: a charge (ch_…) or dispute (dp_…) object that
    // REFERENCES the intent. The previous version of this test put the intent's
    // id in `id`, which Stripe never does, and so could not see the bug the
    // first real test payment exposed.
    const chargeEvent = (type, intentId, object = {}) => {
      const body = {
        id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`, type,
        created: Math.floor(Date.now() / 1000),
        data: { object: { id: `ch_${randomUUID().slice(0, 12)}`, object: "charge", payment_intent: intentId, ...object } },
      };
      const { raw, header } = signed(body);
      return payments.handleWebhook({ rawBody: raw, signatureHeader: header });
    };

    it("escalates refunds and disputes AFTER a successful payment, in Stripe's real payload shapes", async () => {
      // Shapes captured from Stripe test mode (api_version 2026-08-26.dahlia):
      // charge.refunded -> charge (ch_); charge.refund.updated and refund.* ->
      // refund (re_, with charge); charge.dispute.* -> dispute (du_, with charge).
      // All reference the intent in `payment_intent`.
      const m = member();
      const { order, intentId } = await payable(m);
      await webhook("payment_intent.succeeded", intentId, { amount_received: order.payablePence });
      await payments.drainOutbox({ orderId: order.id });
      const ch = `ch_${randomUUID().slice(0, 12)}`;
      const refundObject = { id: `re_${randomUUID().slice(0, 12)}`, object: "refund", charge: ch, status: "succeeded" };
      const disputeObject = { id: `du_${randomUUID().slice(0, 12)}`, object: "dispute", charge: ch, status: "needs_response" };
      for (const [type, object, reason] of [
        ["charge.refunded", { refunded: true, amount_refunded: order.payablePence }, /refund handling .* is not implemented/],
        ["charge.refund.updated", refundObject, /refund handling .* is not implemented/],
        ["refund.created", refundObject, /refund handling .* is not implemented/],
        ["refund.updated", refundObject, /refund handling .* is not implemented/],
        ["charge.dispute.created", disputeObject, /dispute handling is not implemented/],
        ["charge.dispute.funds_withdrawn", disputeObject, /dispute handling is not implemented/],
        ["charge.dispute.closed", { ...disputeObject, status: "lost", payment_intent: { id: intentId } }, /dispute handling is not implemented/],
      ]) {
        const result = await chargeEvent(type, intentId, object);
        assert.equal(result.status, "escalated", type);
        const { rows } = await pool.query(
          "select provider_intent_id, detail from ticketing.payment_events where provider_event_id = $1",
          [`${result.eventId}:ESCALATED`]);
        assert.equal(rows[0].provider_intent_id, intentId, `${type}: recorded against the intent`);
        assert.match(rows[0].detail, reason, `${type}: the real reason, not 'no record of this payment'`);
      }
      // Escalation is not handling: nothing about the order changed.
      assert.equal((await orders.get(order.id, m)).status, "PAID");
    });

    it("lets a person acknowledge each escalation, which clears it from the queue and changes nothing else", async () => {
      const m = member();
      const { order, intentId } = await payable(m);
      await webhook("payment_intent.succeeded", intentId, { amount_received: order.payablePence });
      await payments.drainOutbox({ orderId: order.id });
      const refunds = [];
      for (const type of ["charge.refunded", "refund.created"]) {
        const result = await chargeEvent(type, intentId, { refunded: true, amount_refunded: order.payablePence });
        refunds.push(`${result.eventId}:ESCALATED`);
      }
      const queued = async () => (await payments.attentionQueue({ limit: 1000 })).escalations
        .map((e) => e.provider_event_id).filter((id) => refunds.includes(id)).sort();
      assert.deepEqual(await queued(), [...refunds].sort(), "both escalations are waiting");

      const actor = { kind: "STAFF", ref: "dev:accqui-admin" };
      await assert.rejects(payments.acknowledgeAttention({ kind: "PAYMENT_EVENT", ref: refunds[0], note: "", actor }),
        (e) => e.code === "note_required" && e.httpStatus === 422);
      await assert.rejects(payments.acknowledgeAttention({ kind: "ABANDONED_WORK", ref: refunds[0], note: "retried", actor }),
        (e) => e.code === "invalid_request", "abandoned work is retried, not acknowledged");
      await assert.rejects(payments.acknowledgeAttention({ kind: "PAYMENT_EVENT", ref: "evt_nothing:ESCALATED", note: "n/a", actor }),
        (e) => e.code === "attention_item_not_found" && e.httpStatus === 404);

      const note = "Refunded manually in Stripe; tickets marked not valid for entry";
      const first = await payments.acknowledgeAttention({ kind: "PAYMENT_EVENT", ref: refunds[0], note, actor });
      assert.equal(first.alreadyAcknowledged, false);
      assert.deepEqual(await queued(), [refunds[1]], "only the acknowledged one leaves");
      const again = await payments.acknowledgeAttention({ kind: "PAYMENT_EVENT", ref: refunds[0], note: "other", actor });
      assert.equal(again.alreadyAcknowledged, true);
      assert.equal(again.note, note, "the first acknowledgement stands");
      await payments.acknowledgeAttention({ kind: "PAYMENT_EVENT", ref: refunds[1], note, actor });
      assert.deepEqual(await queued(), []);

      // Nothing else moved: the events stay escalated, the order stays paid.
      const { rows } = await pool.query(
        "select outcome from ticketing.payment_events where provider_event_id = any($1)", [refunds]);
      assert.deepEqual(rows.map((r) => r.outcome), ["ESCALATED", "ESCALATED"]);
      assert.equal((await orders.get(order.id, m)).status, "PAID");
      // And the acknowledgement itself cannot be rewritten, even by the owner.
      await assert.rejects(pool.query(
        "update ticketing.attention_acknowledgements set note = 'x' where ref = $1", [refunds[0]]), /immutable/);
    });

    it("escalates a dispute whose payment_intent is null (documented as nullable)", async () => {
      const result = await chargeEvent("charge.dispute.created", null,
        { id: `du_${randomUUID().slice(0, 12)}`, object: "dispute", charge: `ch_${randomUUID().slice(0, 12)}`, payment_intent: null });
      assert.equal(result.status, "escalated");
    });

    it("ignores event types outside the integration instead of escalating them", async () => {
      // stripe listen forwards every event on the account.
      for (const [type, object] of [
        ["payment_method.attached", { id: `pm_${randomUUID().slice(0, 12)}`, object: "payment_method" }],
        ["balance.available", { object: "balance" }],
      ]) {
        const body = { id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`, type,
          created: Math.floor(Date.now() / 1000), data: { object } };
        const { raw, header } = signed(body);
        const result = await payments.handleWebhook({ rawBody: raw, signatureHeader: header });
        assert.equal(result.status, "ignored", type);
      }
    });

    it("does not escalate the informational charge events every real payment sends", async () => {
      const m = member();
      const { order, intentId } = await payable(m);
      await webhook("payment_intent.succeeded", intentId, { amount_received: order.payablePence });
      for (const type of ["charge.succeeded", "charge.updated"]) {
        const result = await chargeEvent(type, intentId, { status: "succeeded", amount: order.payablePence });
        assert.equal(result.status, "ignored", type);
      }
      const escalated = await pool.query(
        "select count(*)::int as n from ticketing.payment_events where provider_intent_id = $1 and outcome = 'ESCALATED'",
        [intentId]);
      assert.equal(escalated.rows[0].n, 0);
      const intent = await pool.query("select status from ticketing.payment_intents where provider_intent_id = $1", [intentId]);
      assert.equal(intent.rows[0].status, "SUCCEEDED", "a charge event does not move the intent's lifecycle");
    });

    it("still escalates a charge event for an intent it has no record of", async () => {
      const result = await chargeEvent("charge.succeeded", "pi_never_seen_here");
      assert.equal(result.status, "escalated");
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

  });

  /* ── The lost-response race ────────────────────────────────────────────────
   *
   * The case these exist for: `rewards.reserve` SUCCEEDS and its response is
   * lost. Our side sees a transport error and cannot tell that apart from a
   * call that never landed. The old behaviour released the seat after twelve
   * such attempts, leaving the member's points held against an order nothing
   * was looking at any more.
   *
   * The rule now: an unknown external outcome is never resolved by acting.
   * ────────────────────────────────────────────────────────────────────────*/
  describe("recovering a points hold whose response was lost", () => {
    /** An adapter that really takes the hold and then loses the answer. */
    function lossy(base, { loseReserve = true, inspectThrows = null } = {}) {
      return {
        ...base,
        async inspect(args) {
          if (inspectThrows) throw inspectThrows();
          return base.inspect(args);
        },
        async reserve(args) {
          const hold = await base.reserve(args);   // the points ARE held
          if (loseReserve) {
            throw new RewardsUnavailableError("the response was lost in the network");
          }
          return hold;
        },
      };
    }

    const outbox = async (orderId) => (await pool.query(
      "select kind, status, attempts from ticketing.outbox where order_id = $1 order by created_at",
      [orderId])).rows;

    /** Drain until every PENDING item for this order is abandoned or done. */
    // 26 rounds: twelve to abandon the completion, twelve more for the
    // reconciliation it hands over to, and a couple spare.
    async function drainUntilSettled(service, orderId, rounds = 26) {
      for (let attempt = 0; attempt < rounds; attempt += 1) {
        await pool.query(
          "update ticketing.outbox set next_attempt_at = now() where status = 'PENDING' and order_id = $1",
          [orderId]);
        const processed = await service.drainOutbox({ orderId });
        if (processed.length === 0) return;
      }
    }

    it("does NOT release the seat when it cannot establish what Rewards holds", async () => {
      const event = await published({ allocation: 5 });
      const blind = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "2470" });
      const adapter = lossy(blind, {
        // Rewards is unreachable for BOTH questions — the hold and the
        // inspection. This is the state in which nothing may be assumed.
        inspectThrows: () => new RewardsUnavailableError("still unreachable"),
      });
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      const service = new PaymentsRepository(pool, {
        provider, webhookSecret: SECRET, orders: scoped, rewards: adapter, env: { NODE_ENV: "test" } });
      const m = member();

      await assert.rejects(() => scoped.reserve({
        memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: `race-${randomUUID()}`, requestId: "t" }),
      (e) => e.code === "points_hold_pending");

      const { rows } = await pool.query(
        "select id from ticketing.orders where member_ref = $1", [m]);
      const orderId = rows[0].id;
      await drainUntilSettled(service, orderId);

      const order = (await pool.query(
        "select status, points_hold_status from ticketing.orders where id = $1", [orderId])).rows[0];
      assert.equal(order.status, "RESERVED",
        "the seat is NOT returned while a hold may exist against it");
      assert.equal(order.points_hold_status, "PENDING");
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 });

      const items = await outbox(orderId);
      assert.deepEqual(items.map((row) => row.kind),
        ["COMPLETE_POINTS_HOLD", "RECONCILE_POINTS_HOLD"],
        "abandoning the completion hands over to reconciliation, it does not release");
      assert.equal(items[1].status, "ABANDONED",
        "and when reconciliation cannot answer either, it stops rather than guessing");

      // A person can see it, which is the only correct end state here.
      const queue = await service.attentionQueue({});
      assert.ok(queue.abandoned.some((row) => row.order_id === orderId
        && row.kind === "RECONCILE_POINTS_HOLD"));
    });

    it("releases the hold in Rewards first, and only then the seat", async () => {
      // Same start — the response was lost — but Rewards comes back. Now the
      // outcome IS knowable, so reconciliation asks, puts the points back, and
      // only then returns the seat.
      const event = await published({ allocation: 5 });
      const blind = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "2470" });
      let losing = true;
      const adapter = { ...blind, async reserve(args) {
        const hold = await blind.reserve(args);
        if (losing) throw new RewardsUnavailableError("the response was lost in the network");
        return hold;
      } };
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      const service = new PaymentsRepository(pool, {
        provider, webhookSecret: SECRET, orders: scoped, rewards: adapter, env: { NODE_ENV: "test" } });
      const m = member();

      await assert.rejects(() => scoped.reserve({
        memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: `race-${randomUUID()}`, requestId: "t" }),
      (e) => e.code === "points_hold_pending");
      const orderId = (await pool.query(
        "select id from ticketing.orders where member_ref = $1", [m])).rows[0].id;

      // The hold really is live in Rewards, and the member's balance shows it.
      const duringOutage = await blind.inspect({ memberRef: m, orderRef: orderId });
      assert.equal(duringOutage.known, true);
      assert.equal(duringOutage.status, "HELD");
      assert.equal((await blind.balance(m)).spendable, 2470 - 400,
        "the points are encumbered — this is exactly what must not be left behind");

      // The retry adopts the existing hold rather than taking a second, so the
      // order completes normally. That is the happy recovery.
      losing = false;
      await drainUntilSettled(service, orderId);
      const recovered = (await pool.query(
        "select status, points_hold_status, points_hold_ref from ticketing.orders where id = $1",
        [orderId])).rows[0];
      assert.equal(recovered.points_hold_status, "HELD");
      assert.equal(recovered.points_hold_ref, duringOutage.holdId,
        "the SAME hold, adopted — not a second one taken");
      assert.equal(recovered.status, "RESERVED");
      assert.equal((await blind.balance(m)).spendable, 2470 - 400,
        "and still exactly one hold's worth of points encumbered");
    });

    it("puts the points back when the order can never be completed", async () => {
      // The hold exists, but the completion is terminally refused. The seat may
      // only go back AFTER Rewards confirms the points have.
      const event = await published({ allocation: 5 });
      const blind = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "2470" });
      const released = [];
      // Rewards is unreachable for BOTH questions while the completion item is
      // retrying — otherwise the very first retry would `inspect`, find the
      // hold and adopt it, which is the happy path covered above. This is the
      // unhappy one: twelve attempts learn nothing, and only afterwards does
      // Rewards come back.
      let blind_to_inspect = true;
      const adapter = {
        ...blind,
        async inspect(args) {
          if (blind_to_inspect) throw new RewardsUnavailableError("still unreachable");
          return blind.inspect(args);
        },
        async reserve(args) {
          await blind.reserve(args);   // really held
          throw new RewardsUnavailableError("the response was lost in the network");
        },
        async release(args) { released.push(args.holdId); return blind.release(args); },
      };
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      const service = new PaymentsRepository(pool, {
        provider, webhookSecret: SECRET, orders: scoped, rewards: adapter, env: { NODE_ENV: "test" } });
      const m = member();
      await assert.rejects(() => scoped.reserve({
        memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: `race-${randomUUID()}`, requestId: "t" }),
      (e) => e.code === "points_hold_pending");
      const orderId = (await pool.query(
        "select id from ticketing.orders where member_ref = $1", [m])).rows[0].id;
      const holdId = (await blind.inspect({ memberRef: m, orderRef: orderId })).holdId;
      assert.equal((await blind.balance(m)).spendable, 2470 - 400,
        "the points really are held — this is the state that used to be stranded");

      // Twelve failures abandon the completion and enqueue reconciliation.
      // Rewards comes back before reconciliation runs, so it can resolve.
      await drainUntilSettled(service, orderId, 13);
      assert.equal((await pool.query(
        "select status from ticketing.orders where id = $1", [orderId])).rows[0].status,
      "RESERVED", "abandoning the completion released nothing by itself");
      blind_to_inspect = false;
      await drainUntilSettled(service, orderId);

      assert.deepEqual(released, [holdId], "the hold was released, by id");
      const order = (await pool.query(
        "select status, released_reason, points_hold_status from ticketing.orders where id = $1",
        [orderId])).rows[0];
      assert.equal(order.status, "RELEASED");
      assert.equal(order.released_reason, "POINTS_HOLD_FAILED");
      assert.equal(order.points_hold_status, "FAILED");
      assert.deepEqual(await held(event.id), { held: 0, committed: 0 }, "the seat went back too");
      assert.equal((await blind.balance(m)).spendable, 2470,
        "and NOTHING is stranded — the member has every point back");
    });

    it("refuses to release an order whose points Rewards says were spent", async () => {
      // A contradiction between two systems: an order that never became payable
      // cannot have had its points redeemed. Releasing the seat would tidy the
      // evidence away, so it does not happen.
      const event = await published({ allocation: 5 });
      const blind = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "2470" });
      const adapter = {
        ...blind,
        async reserve(args) {
          await blind.reserve(args);
          throw new RewardsUnavailableError("the response was lost in the network");
        },
        async inspect(args) {
          const found = await blind.inspect(args);
          return found.known ? { ...found, status: "redeemed" } : found;
        },
        async release() { throw new Error("must never be called for a redeemed hold"); },
      };
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      const m = member();
      await assert.rejects(() => scoped.reserve({
        memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: `race-${randomUUID()}`, requestId: "t" }),
      (e) => e.code === "points_hold_pending");
      const orderId = (await pool.query(
        "select id from ticketing.orders where member_ref = $1", [m])).rows[0].id;

      await assert.rejects(() => scoped.resolveUnheldOrder({
        orderId, memberRef: m, requestId: "t", reason: "test" }),
      (e) => e.code === "points_hold_redeemed_unexpectedly");
      assert.equal((await pool.query(
        "select status from ticketing.orders where id = $1", [orderId])).rows[0].status,
      "RESERVED", "nothing was released");
    });

    it("never releases an order that reached payment, whatever the queue says", async () => {
      // Defence in depth: even if a reconciliation item somehow outlived its
      // order's progress, the release refuses once the order is no longer a
      // PENDING-points reservation.
      const m = member();
      const { order } = await reservedOrder(m, { requestedPoints: 400 });
      await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      const result = await orders.resolveUnheldOrder({
        orderId: order.id, memberRef: m, requestId: "t", reason: "test" });
      assert.deepEqual(result, { released: false, action: "not_applicable", status: "PENDING_PAYMENT" });
    });

    it("reconciliation is idempotent and a replay commits nothing twice", async () => {
      const event = await published({ allocation: 5 });
      const blind = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "2470" });
      const adapter = { ...blind, async reserve(args) {
        await blind.reserve(args);
        throw new RewardsUnavailableError("lost");
      } };
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      const m = member();
      await assert.rejects(() => scoped.reserve({
        memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: `race-${randomUUID()}`, requestId: "t" }),
      (e) => e.code === "points_hold_pending");
      const orderId = (await pool.query(
        "select id from ticketing.orders where member_ref = $1", [m])).rows[0].id;

      const first = await scoped.resolveUnheldOrder({ orderId, memberRef: m, requestId: "t" });
      const second = await scoped.resolveUnheldOrder({ orderId, memberRef: m, requestId: "t" });
      assert.equal(first.released, true);
      assert.equal(second.released, false, "the second run finds nothing left to do");
      assert.equal((await blind.balance(m)).spendable, 2470);
      assert.deepEqual(await held(event.id), { held: 0, committed: 0 });
    });
  });

  describe("two workers, one queue", () => {
    it("does not hand the same item to a second drainer while the first is working", async () => {
      // `for update skip locked` only holds a row for the length of the SELECT's
      // transaction, which commits before any work runs. Without a lease, a
      // second worker claims an item the first is still performing — two
      // processes calling Rewards about one order at once.
      const m = member();
      const { order } = await reservedOrder(m, { requestedPoints: 400 });
      await pool.query(`
        insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
        values ('RECONCILE_POINTS_HOLD', $1, $2, $3)
      `, [order.id, `lease-probe:${order.id}`, JSON.stringify({ memberRef: m })]);

      const first = await payments.drainOutbox({ orderId: order.id });
      assert.equal(first.length, 1, "the first drainer takes it");

      const second = await payments.drainOutbox({ orderId: order.id });
      assert.deepEqual(second, [], "a second drainer finds nothing to take");
    });

    it("gives the item back when the lease expires, so a dead worker strands nothing", async () => {
      const m = member();
      const { order } = await reservedOrder(m, { requestedPoints: 400 });
      const { rows } = await pool.query(`
        insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
        values ('RECONCILE_POINTS_HOLD', $1, $2, $3) returning id
      `, [order.id, `lease-expiry:${order.id}`, JSON.stringify({ memberRef: m })]);

      await payments.drainOutbox({ orderId: order.id });
      // Stand in for a worker killed mid-item: the row was claimed, never
      // finished, and its lease has now run out. What the first drain actually
      // did with the item is beside the point — this is about the window, so
      // the row is put back into the state a killed worker would have left it
      // in, `completed_at` cleared along with the status.
      await pool.query(
        "update ticketing.outbox set status = 'PENDING', completed_at = null,"
        + " next_attempt_at = now() - interval '1 minute' where id = $1",
        [rows[0].id]);
      const later = await payments.drainOutbox({ orderId: order.id });
      assert.equal(later.length, 1, "the next drain picks it up again");
    });
  });

  describe("reconciliation against the provider", () => {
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

    it("says plainly what notifies anybody, and what does not", async () => {
      // A queue entry is not an alert. The worker's log line is only an alert
      // once the deployment configures one; the text must not claim more.
      const queue = await payments.attentionQueue({});
      assert.match(queue.notification, /events attention required/);
      assert.match(queue.notification, /ONLY if a log-based alert/);
      assert.match(queue.recovery, /\/v1\/staff\/orders\/outbox\/\{id\}\/retry/);
    });

    it("counts what is waiting for a person, with nothing identifying in it", async () => {
      const before = await payments.attentionCounts();
      await abandoned(member());
      const after = await payments.attentionCounts();
      assert.equal(after.abandoned, before.abandoned + 1);
      assert.equal(after.total, after.escalations + after.abandoned + after.unresolvedDeliveries);
      assert.deepEqual(Object.keys(after).sort(), ["abandoned", "escalations", "total", "unresolvedDeliveries"]);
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

  describe("cancelling a payment attempt through the provider", () => {
    async function payable(m, overrides = {}) {
      const { event, order } = await reservedOrder(m, overrides);
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      return { event, order, intentId: intent.paymentIntentId };
    }
    /** Wrap the simulator so a test can say what the provider reports next. */
    function scripted(overrides) {
      return new PaymentsRepository(pool, {
        provider: { ...provider, kind: "development", ...overrides }, webhookSecret: SECRET, orders, rewards,
        env: { NODE_ENV: "test" } });
    }

    it("cancels at the provider, confirms it, clears the attempt, and keeps seat and points until release", async () => {
      const m = member();
      const { event, order, intentId } = await payable(m, { requestedPoints: 400 });
      const heldPoints = (await rewards.balance(m)).spendable;

      const result = await payments.cancelOpenAttempt({ orderId: order.id, memberRef: m, staffRef: "dev:staff", requestId: "t" });
      assert.deepEqual(result.outcomes, [{ paymentIntentId: intentId, outcome: "cancelled" }]);
      assert.equal(result.cannotSucceed, true);
      assert.equal((await provider.getPaymentIntent(intentId)).status, "canceled", "cancelled AT THE PROVIDER");

      const after = await orders.get(order.id, m);
      assert.equal(after.status, "RESERVED");
      assert.equal(after.paymentAttemptRef, null);
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 }, "cancelling released nothing");
      assert.equal((await rewards.balance(m)).spendable, heldPoints, "points still held");

      // A late webhook for the same cancellation is recorded and changes nothing.
      const late = await webhook("payment_intent.canceled", intentId, {}, Math.floor(Date.now() / 1000) - 5);
      assert.equal(late.result.status, "stale");

      await payments.assertCannotSucceed(order.id);
      const released = await orders.release(order.id, m, "PAYMENT_ABANDONED", { requestId: "t" });
      assert.equal(released.status, "RELEASED");
      assert.deepEqual(await held(event.id), { held: 0, committed: 0 });
      assert.equal((await rewards.balance(m)).spendable, heldPoints + 400, "the 400 points came back exactly once");
      const again = await orders.release(order.id, m, "PAYMENT_ABANDONED", { requestId: "t" });
      assert.equal(again.status, "RELEASED");
      assert.equal((await rewards.balance(m)).spendable, heldPoints + 400, "a repeated release returns nothing twice");
    });

    it("abandons an unpaid checkout as one staff operation and replays without double release", async () => {
      const m = member();
      const { event, order, intentId } = await payable(m, { requestedPoints: 400 });
      const heldPoints = (await rewards.balance(m)).spendable;

      const first = await payments.abandonCheckout({
        orderId: order.id, staffRef: "dev:staff", requestId: "abandon-1",
      });
      assert.equal(first.status, "RELEASED");
      assert.equal(first.releasePending, false);
      assert.deepEqual(first.cancellation, [{ paymentIntentId: intentId, outcome: "cancelled" }]);
      assert.deepEqual(await held(event.id), { held: 0, committed: 0 });
      assert.equal((await rewards.balance(m)).spendable, heldPoints + 400);

      const replay = await payments.abandonCheckout({
        orderId: order.id, staffRef: "dev:staff", requestId: "abandon-2",
      });
      assert.equal(replay.status, "RELEASED");
      assert.equal(replay.releasePending, false);
      assert.deepEqual(replay.cancellation, [{ paymentIntentId: intentId, outcome: "already_cancelled" }]);
      assert.deepEqual(await held(event.id), { held: 0, committed: 0 }, "inventory returned once");
      assert.equal((await rewards.balance(m)).spendable, heldPoints + 400, "points returned once");
    });

    it("keeps inventory held when Stripe is uncertain and resumes a pending Rewards release", async () => {
      const m = member();
      const { event, order } = await payable(m, { requestedPoints: 400 });
      const heldPoints = (await rewards.balance(m)).spendable;
      const uncertain = scripted({
        cancelPaymentIntent: async () => { throw new PaymentError("cannot cancel", "provider_unavailable", 503); },
        getPaymentIntent: async (id) => ({ id, status: "processing" }),
      });

      await assert.rejects(
        () => uncertain.abandonCheckout({ orderId: order.id, staffRef: "dev:staff", requestId: "uncertain" }),
        (error) => error.code === "payment_outcome_uncertain",
      );
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 });
      assert.equal((await rewards.balance(m)).spendable, heldPoints);
      assert.equal((await orders.get(order.id, m)).status, "PENDING_PAYMENT");

      const unavailableRewards = {
        ...rewards,
        async release() { throw new RewardsUnavailableError("Rewards is unavailable"); },
      };
      const pendingOrders = new OrdersRepository(pool, unavailableRewards, { NODE_ENV: "test" });
      const pendingPayments = new PaymentsRepository(pool, {
        provider, webhookSecret: SECRET, orders: pendingOrders, rewards: unavailableRewards,
        env: { NODE_ENV: "test" },
      });
      const pending = await pendingPayments.abandonCheckout({
        orderId: order.id, staffRef: "dev:staff", requestId: "pending-release",
      });
      assert.equal(pending.status, "RESERVED");
      assert.equal(pending.releasePending, true);
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 }, "seat stays held until Rewards confirms");
      assert.equal((await rewards.balance(m)).spendable, heldPoints, "points are not guessed released");

      const resumed = await payments.abandonCheckout({
        orderId: order.id, staffRef: "dev:staff", requestId: "resume-release",
      });
      assert.equal(resumed.status, "RELEASED");
      assert.equal(resumed.releasePending, false);
      assert.deepEqual(await held(event.id), { held: 0, committed: 0 });
      assert.equal((await rewards.balance(m)).spendable, heldPoints + 400);
    });

    it("refuses the abandoned-checkout control when no Stripe attempt exists", async () => {
      const m = member();
      const { order } = await reservedOrder(m);
      await assert.rejects(
        () => payments.abandonCheckout({ orderId: order.id, staffRef: "dev:staff", requestId: "no-attempt" }),
        (error) => error.code === "payment_attempt_not_found",
      );
      assert.equal((await orders.get(order.id, m)).status, "RESERVED");
    });

    it("loses the race to a success: settles it, releases nothing, and release is refused", async () => {
      const m = member();
      const { event, order } = await payable(m);
      const racing = scripted({
        cancelPaymentIntent: async () => { throw new PaymentError("cannot cancel a succeeded intent", "payment_intent_unexpected_state", 502); },
        getPaymentIntent: async (id) => ({ id, status: "succeeded", amountReceivedPence: order.payablePence }),
      });
      const result = await racing.cancelOpenAttempt({ orderId: order.id, memberRef: m, requestId: "t" });
      assert.equal(result.outcomes[0].outcome, "succeeded_instead");
      assert.equal(result.cannotSucceed, false);
      await payments.drainOutbox({ orderId: order.id });
      assert.equal((await orders.get(order.id, m)).status, "PAID");
      assert.deepEqual(await held(event.id), { held: 0, committed: 1 });
      await assert.rejects(() => payments.assertCannotSucceed(order.id), (e) => e.code === "already_paid");
    });

    it("retains every hold when the provider outcome is uncertain", async () => {
      const m = member();
      const { event, order, intentId } = await payable(m, { requestedPoints: 400 });
      const spendable = (await rewards.balance(m)).spendable;
      for (const status of ["processing", "requires_action"]) {
        const unsure = scripted({
          cancelPaymentIntent: async () => { throw new PaymentError("cannot cancel", "payment_intent_unexpected_state", 502); },
          getPaymentIntent: async (id) => ({ id, status }),
        });
        const result = await unsure.cancelOpenAttempt({ orderId: order.id, memberRef: m, requestId: "t" });
        assert.equal(result.outcomes[0].outcome, "uncertain", status);
        assert.equal(result.cannotSucceed, false);
        await assert.rejects(() => unsure.assertCannotSucceed(order.id), (e) => e.code === "payment_outcome_uncertain");
      }
      const unreachable = scripted({
        cancelPaymentIntent: async () => { throw new PaymentError("down", "provider_unavailable", 503); },
        getPaymentIntent: async () => { throw new PaymentError("down", "provider_unavailable", 503); },
      });
      assert.equal((await unreachable.cancelOpenAttempt({ orderId: order.id, memberRef: m, requestId: "t" })).outcomes[0].outcome, "uncertain");
      await assert.rejects(() => unreachable.assertCannotSucceed(order.id), (e) => e.code === "payment_outcome_uncertain");

      const after = await orders.get(order.id, m);
      assert.equal(after.status, "PENDING_PAYMENT");
      assert.equal(after.paymentAttemptRef, intentId);
      assert.deepEqual(await held(event.id), { held: 1, committed: 0 });
      assert.equal((await rewards.balance(m)).spendable, spendable);
      const { rows } = await pool.query("select status from ticketing.payment_intents where provider_intent_id = $1", [intentId]);
      assert.equal(rows[0].status, "REQUIRES_PAYMENT", "nothing recorded as cancelled on a guess");
    });

    it("escalates a success reported for an intent already recorded as cancelled", async () => {
      const m = member();
      const { order, intentId } = await payable(m);
      await payments.cancelOpenAttempt({ orderId: order.id, memberRef: m, requestId: "t" });
      const { result } = await webhook("payment_intent.succeeded", intentId,
        { amount_received: order.payablePence }, Math.floor(Date.now() / 1000) + 60);
      assert.equal(result.status, "escalated");
      assert.notEqual((await orders.get(order.id, m)).status, "PAID");
    });

    it("refuses release while a payment attempt is still payable with the provider", async () => {
      const m = member();
      const { order } = await payable(m);
      await assert.rejects(() => payments.assertCannotSucceed(order.id), (e) => e.code === "payment_outcome_uncertain");
    });
  });

  describe("paid is not fulfilled", () => {
    it("leaves a paid order awaiting fulfilment when no ticket issuer is configured", async () => {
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
        "payment alone must never mark an order fulfilled");
    });

    it("queues issuance as durable work rather than inferring it from payment", async () => {
      // Replaces "has no code path that sets ISSUED". Issuance now exists
      // (tickets.test.js), so the guard is the rule that remains: settlement
      // ENQUEUES issuance, and with no issuer the item stays queued with the
      // order still pending, instead of anything being marked issued.
      const m = member();
      const { order } = await reservedOrder(m);
      const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      await webhook("payment_intent.succeeded", intent.paymentIntentId,
        { amount_received: order.payablePence });
      await payments.drainOutbox({ orderId: order.id });
      await payments.drainOutbox({ orderId: order.id, now: new Date(Date.now() + 60_000) });
      const { rows } = await pool.query(
        "select kind, status, attempts from ticketing.outbox where order_id = $1 and kind = 'ISSUE_TICKETS'",
        [order.id]);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].status, "PENDING");
      assert.ok(rows[0].attempts >= 1, "it was attempted and refused, not silently skipped");
      const issued = await pool.query(
        "select fulfilment_status from ticketing.orders where id = $1", [order.id]);
      assert.equal(issued.rows[0].fulfilment_status, "PENDING");
    });
  });
});
