// The Events side of the Rewards service boundary (Rewards migration 016),
// AS THE RESTRICTED ROLES against real PostgreSQL.
//
// What this proves:
//   * a decision Rewards has already been overtaken on is recognised as
//     overtaken, not retried for ever and not recorded as if it had applied;
//   * a contradiction — Rewards cannot settle points for an order that was paid,
//     or Rewards has applied a decision this service never sent — becomes a
//     DURABLE ATTENTION CASE on the first failure, with the tickets withheld and
//     nothing rewritten to hide it;
//   * the worker cannot spend a customer's points on their behalf: without a
//     live customer session it can only find an existing hold or give the seat
//     back.
//
// Rewards here is the development stand-in, which since this change enforces the
// same fence, the same hold/order binding and the same terminal states as the
// service. The behaviour against the REAL local Rewards service is a separate
// demonstration, recorded in the handoff; this is evidence about THIS service's
// state machine.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import { EventsRepository } from "../src/repository.js";
import { OrdersRepository } from "../src/orders.js";
import { PaymentsRepository } from "../src/payments.js";
import { createDevelopmentPaymentProvider } from "../src/stripe.js";
import {
  createDevelopmentRewardsAdapter, RewardsRefusedError, RewardsUnavailableError,
} from "../src/rewards-adapter.js";

const OWNER_URL = process.env.TEST_DATABASE_URL;
const API_URL = process.env.TEST_API_DATABASE_URL;
const WORKER_URL = process.env.TEST_WORKER_DATABASE_URL;
const SKIP = (!OWNER_URL || !API_URL || !WORKER_URL)
  && "TEST_DATABASE_URL, TEST_API_DATABASE_URL and TEST_WORKER_DATABASE_URL must all be set";

const STAFF = { kind: "STAFF", ref: "dev:tester", scope: "accqui", source: "development" };
const SECRET = "whsec_test_secret";
const ENV = { NODE_ENV: "test" };
const LATER = () => new Date(Date.now() + 15 * 60 * 1000);

describe("the Events side of the Rewards service boundary", { skip: SKIP }, () => {
  let owner; let apiPool; let workerPool;
  let base; let rewards; let provider;
  let api; let worker;

  /** Rewards with switches, including one that refuses to spend on behalf of a
   *  customer who is not there — which is what the worker always faces. */
  function controllable(inner) {
    const control = { refuseReserve: null, before: null };
    const wrap = (op) => async (args = {}) => {
      if (control.before) await control.before(op, args);
      if (op === "reserve" && control.refuseReserve) {
        throw new RewardsRefusedError(control.refuseReserve.message, control.refuseReserve.code);
      }
      return inner[op](args);
    };
    return {
      kind: "test-controllable",
      balance: (m) => inner.balance(m),
      reserve: wrap("reserve"),
      inspect: wrap("inspect"),
      attachPaymentAttempt: wrap("attachPaymentAttempt"),
      clearPaymentAttempt: wrap("clearPaymentAttempt"),
      redeem: wrap("redeem"),
      release: wrap("release"),
      control,
      reset() { control.refuseReserve = null; control.before = null; },
    };
  }

  function wire(pool) {
    const orders = new OrdersRepository(pool, rewards, ENV);
    const payments = new PaymentsRepository(pool, { provider, webhookSecret: SECRET, orders, rewards, env: ENV });
    return { events: new EventsRepository(pool), orders, payments };
  }

  before(async () => {
    owner = new pg.Pool({ connectionString: OWNER_URL, max: 6 });
    apiPool = new pg.Pool({ connectionString: API_URL, max: 8, application_name: "svc-api" });
    workerPool = new pg.Pool({ connectionString: WORKER_URL, max: 8, application_name: "svc-worker" });
    base = createDevelopmentRewardsAdapter({
      ...ENV, EVENTS_DEV_REWARDS_ADAPTER: "true", EVENTS_DEV_REWARDS_SEED_POINTS: "100000" });
    rewards = controllable(base);
    provider = createDevelopmentPaymentProvider({ ...ENV, EVENTS_DEV_PAYMENTS: "true" });
    api = wire(apiPool);
    worker = wire(workerPool);
  });
  after(async () => { await Promise.all([owner.end(), apiPool.end(), workerPool.end()]); });
  beforeEach(() => { rewards.reset(); });

  const member = () => `supabase:${randomUUID()}`;
  const row = async (orderId) => (await owner.query(
    "select * from ticketing.orders where id = $1", [orderId])).rows[0];
  const inventory = async (eventId) => (await owner.query(
    "select held, committed from ticketing.event_inventory where event_id = $1", [eventId])).rows[0];
  const outbox = async (orderId, kind) => (await owner.query(
    "select status, attempts, left(coalesce(last_error,''), 120) as last_error from ticketing.outbox"
    + " where order_id = $1 and kind = $2", [orderId, kind])).rows;
  const audits = async (orderId, action) => (await owner.query(
    "select count(*)::int as n from ticketing.audit_events where resource_ref = $1 and action = $2",
    [orderId, action])).rows[0].n;

  async function published(allocation = 10) {
    const event = await api.events.createEvent(STAFF, {
      title: "Service Boundary Test Event", description: "A test event.",
      venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
      startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
      timezone: "Europe/London", entryConditions: [],
      regularPence: 1200, minimumPence: 1000, allocation,
    }, { requestId: "t" });
    await api.events.transition(STAFF, event.id, "PUBLISHED", { requestId: "t" });
    return api.events.getForStaff(event.id);
  }

  async function reserved(m, { quantity = 2, requestedPoints = 800 } = {}) {
    const event = await published();
    const { order } = await api.orders.reserve({
      memberRef: m, eventId: event.id, quantity, requestedPoints, pricingVersion: event.pricingVersion,
      idempotencyKey: `svc-${randomUUID()}`, requestId: "t" });
    return { event, order };
  }

  async function drain(orderId, { passes = 6 } = {}) {
    const out = [];
    for (let i = 0; i < passes; i += 1) {
      const batch = await worker.payments.drainOutbox({ orderId, now: LATER() });
      out.push(...batch);
      if (batch.length === 0) break;
    }
    return out;
  }

  function webhook(type, intentId, extra = {}) {
    const body = { id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`, type,
      created: Math.floor(Date.now() / 1000), data: { object: { id: intentId, ...extra } } };
    const raw = Buffer.from(JSON.stringify(body));
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", SECRET).update(Buffer.concat([Buffer.from(`${t}.`), raw])).digest("hex");
    return api.payments.handleWebhook({ rawBody: raw, signatureHeader: `t=${t},v1=${v1}` });
  }

  // ── Spending needs the customer ──────────────────────────────────────────

  it("the worker cannot spend a customer's points: it finds the hold or gives the seat back", async () => {
    // Rewards requires the customer's live session to RESERVE. A worker has
    // none — by design, since it runs long after checkout — so when the inline
    // attempt has not already taken the hold, the seat goes back rather than
    // the points being spent on the customer's behalf.
    const m = member();
    // The inline attempt, made while the customer is there, cannot reach
    // Rewards. The order and its durable item survive; the worker picks it up
    // later, with no customer session at all.
    let firstReserve = true;
    rewards.control.before = async (op) => {
      if (op === "reserve" && firstReserve) {
        firstReserve = false;
        throw new RewardsUnavailableError("injected outage");
      }
    };
    const attempt = await reserved(m).catch((error) => error);
    rewards.control.before = null;
    assert.match(String(attempt.message ?? attempt), /could not confirm your points discount/i,
      "the customer is told, rather than the order quietly proceeding without its discount");
    const pending = await owner.query(
      "select * from ticketing.orders where member_ref = $1", [m]);
    const order = { id: pending.rows[0].id };
    const event = { id: pending.rows[0].event_id };
    rewards.control.refuseReserve = {
      code: "customer_session_required", message: "A signed-in customer session is required to spend points" };

    const before = await row(order.id);
    assert.equal(before.points_hold_status, "PENDING", "the hold was not taken yet");
    await drain(order.id);

    const after = await row(order.id);
    assert.equal(after.status, "RELEASED");
    assert.equal(after.points_hold_ref, null, "nothing was held for this order");
    assert.deepEqual(await inventory(event.id), { held: 0, committed: 0 }, "the seat went back");
    const hold = await base.inspect({ memberRef: m, orderRef: order.id });
    assert.equal(hold.known, false, "no points were spent for an absent customer");
  });

  it("adopts a hold the inline attempt took but lost the response to", async () => {
    const m = member();
    const { order } = await reserved(m);
    assert.equal((await row(order.id)).points_hold_status, "HELD");
    // Now make any further reserve impossible and re-run the durable item: the
    // worker must recognise the existing hold rather than release the seat.
    rewards.control.refuseReserve = {
      code: "customer_session_required", message: "A signed-in customer session is required to spend points" };
    await drain(order.id);
    const after = await row(order.id);
    assert.equal(after.status, "RESERVED");
    assert.equal(after.points_hold_status, "HELD");
  });

  // ── Being overtaken ──────────────────────────────────────────────────────

  it("a delayed request cannot undo a newer decision, and is recognised as overtaken", async () => {
    // THE REPRODUCED DEFECT, from the other side. Before the fence, this worker's
    // in-flight attach landed after the newer clear and left Rewards recording a
    // payment attempt this order no longer had — and, in the mirror case, left
    // Rewards with NO attempt while a payment was live, which is what made an
    // unsafe release possible.
    const m = member();
    const { order } = await reserved(m);

    // Generation 1, unsynced: Rewards was unreachable when the attempt opened.
    rewards.control.before = async (op) => {
      if (op === "attachPaymentAttempt") throw new RewardsUnavailableError("injected outage");
    };
    await api.orders.attachPaymentAttempt(order.id, m, "pi_A", { requestId: "t" });
    rewards.control.before = null;

    // An old worker run starts and is paused inside its Rewards attach.
    let release; const paused = new Promise((resolve) => { release = resolve; });
    let reached; const entered = new Promise((resolve) => { reached = resolve; });
    rewards.control.before = async (op) => {
      if (op === "attachPaymentAttempt") { reached(); await paused; }
    };
    const oldRun = worker.orders.syncPointsHold({ orderId: order.id, memberRef: m, requestId: "old-run" });
    await entered;

    // Meanwhile the attempt is cancelled: generation 2, applied to Rewards.
    rewards.control.before = null;
    await api.orders.clearPaymentAttempt(order.id, m, { requestId: "t", paymentAttemptRef: "pi_A" });
    assert.equal((await base.inspect({ memberRef: m, orderRef: order.id })).sourceGeneration, 2);

    release();
    const outcome = await oldRun;
    assert.equal(outcome.action, "superseded", "the old run defers to the newer generation");
    const hold = await base.inspect({ memberRef: m, orderRef: order.id });
    assert.equal(hold.paymentAttemptRef, null, "the cancelled attempt was NOT put back");
    assert.equal(hold.sourceGeneration, 2, "and Rewards still holds the newer decision");
    assert.equal((await row(order.id)).points_synced_generation, 2);
  });

  it("refuses to record a Rewards decision this service never sent", async () => {
    const m = member();
    const { order } = await reserved(m);
    // Rewards ends up at a generation this order never reached — only possible
    // if something else moved this hold. Guessing would hide it.
    const hold = await base.inspect({ memberRef: m, orderRef: order.id });
    await base.attachPaymentAttempt({
      memberRef: m, holdId: hold.holdId, orderRef: order.id,
      paymentAttemptRef: "pi_elsewhere", sourceGeneration: 9 });
    await api.orders.attachPaymentAttempt(order.id, m, "pi_ours", { requestId: "t" })
      .catch((error) => error);

    const failure = await worker.orders.syncPointsHold({
      orderId: order.id, memberRef: m, requestId: "t" }).catch((error) => error);
    assert.equal(failure.code, "points_hold_generation_ahead");
    assert.equal(failure.terminal, true, "a contradiction is not retried for ever");
  });

  // ── Settlement against points that are no longer there ───────────────────

  it("never settles against returned points: it stops, withholds tickets and asks for a person", async () => {
    const m = member();
    const { event, order } = await reserved(m);
    const intent = await api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    const hold = await base.inspect({ memberRef: m, orderRef: order.id });

    // Something outside this service returned the points while the payment was
    // live. (With service-only Rewards routes a customer can no longer do this;
    // the behaviour still has to be right when it happens.)
    await base.clearPaymentAttempt({
      memberRef: m, holdId: hold.holdId, orderRef: order.id,
      paymentAttemptRef: intent.paymentIntentId, sourceGeneration: 50 });
    await base.release({
      memberRef: m, holdId: hold.holdId, orderRef: order.id,
      reason: "CUSTOMER_CANCELLED", sourceGeneration: 51 });

    provider.simulate(intent.paymentIntentId, "succeeded");
    const paid = await row(order.id);
    assert.equal((await webhook("payment_intent.succeeded", intent.paymentIntentId, {
      amount: paid.payable_pence, amount_received: paid.payable_pence, currency: "gbp",
    })).status, "applied");

    const results = await drain(order.id);
    const settle = results.filter((result) => result.kind === "SETTLE_ORDER");
    assert.equal(settle.length, 1, "it is attempted once, not twelve times");

    const settleItems = await outbox(order.id, "SETTLE_ORDER");
    assert.equal(settleItems[0].status, "ABANDONED", "a durable attention case, immediately");
    assert.match(settleItems[0].last_error, /cannot settle its points/i);
    assert.equal(settleItems[0].attempts, 1);

    assert.equal(await audits(order.id, "order.points_hold_unusable_at_settlement"), 1,
      "recorded, not hidden");
    assert.deepEqual(await outbox(order.id, "ISSUE_TICKETS"), [], "no tickets were issued");
    const after = await row(order.id);
    assert.equal(after.status, "PAID", "the customer paid; that is not undone");
    assert.deepEqual(await inventory(event.id), { held: 0, committed: 2 }, "and the seat is theirs");

    const queue = await worker.payments.attentionQueue();
    assert.ok(queue.abandoned.some((item) => item.order_id === order.id && item.kind === "SETTLE_ORDER"));
    // The service itself tells nobody; the worker's log line is what an alert reads.
    assert.match(queue.notification, /the service sends nothing itself/, "and the service tells nobody itself");
    assert.ok((await worker.payments.attentionCounts()).abandoned >= 1, "and the alertable count includes it");
  });

  it("keeps a transient failure retryable, so only contradictions abandon early", async () => {
    const m = member();
    const { order } = await reserved(m);
    await api.orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" }).catch(() => {});
    rewards.control.before = async (op) => {
      if (op === "inspect") throw new Error("injected transport failure");
    };
    await drain(order.id, { passes: 1 });
    rewards.control.before = null;
    const items = await outbox(order.id, "SYNC_POINTS_HOLD");
    assert.ok(items.some((item) => item.status === "PENDING" && item.attempts >= 1),
      "an unknown outcome stays in the queue rather than being abandoned");
  });
});
