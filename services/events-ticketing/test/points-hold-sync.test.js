// Payment attempts, release and the Rewards points hold (migration 012), run
// AS THE RESTRICTED ROLES against real PostgreSQL.
//
// What this proves:
//   * no Rewards request is made while an API or worker connection has a
//     transaction open, and a slow Rewards call blocks neither other buyers nor
//     other writers of the order;
//   * the local payment attempt is durable before Rewards is asked; a client
//     secret is only handed out once Rewards has confirmed it;
//   * crashes before and after each local commit, and a Rewards success whose
//     response is lost, converge without repeating an effect;
//   * a release returns the seat only after Rewards confirms the points, exactly
//     once, including with overlapping workers and a worker that outlives its
//     lease;
//   * a stale write from a superseded run is detected and corrected;
//   * payment success wins over a pending release, a decline keeps the attempt
//     open, and nothing releases while a payment can still complete;
//   * retries return the original result; conflicting requests are refused;
//   * pricing stays frozen and history stays append-only.
//
// Rewards is the DEVELOPMENT adapter wrapped with fault injection (outage,
// delay gates, lost responses). The payment provider is the development
// simulator. This is evidence about this service's transaction boundaries and
// state machine, not about Stripe or the deployed Rewards service.
//
// Requires TEST_DATABASE_URL (owner), TEST_API_DATABASE_URL and
// TEST_WORKER_DATABASE_URL (restricted login roles), as restricted-roles.test.js.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import { EventsRepository } from "../src/repository.js";
import { OrdersRepository } from "../src/orders.js";
import { PaymentsRepository } from "../src/payments.js";
import { createDevelopmentPaymentProvider } from "../src/stripe.js";
import { createDevelopmentRewardsAdapter, RewardsUnavailableError } from "../src/rewards-adapter.js";

const OWNER_URL = process.env.TEST_DATABASE_URL;
const API_URL = process.env.TEST_API_DATABASE_URL;
const WORKER_URL = process.env.TEST_WORKER_DATABASE_URL;
const SKIP = (!OWNER_URL || !API_URL || !WORKER_URL)
  && "TEST_DATABASE_URL, TEST_API_DATABASE_URL and TEST_WORKER_DATABASE_URL must all be set";

const STAFF = { kind: "STAFF", ref: "dev:tester", scope: "accqui", source: "development" };
const SECRET = "whsec_test_secret";
const ENV = { NODE_ENV: "test" };
const APP_NAMES = ["pts-api", "pts-worker"];
const LATER = () => new Date(Date.now() + 15 * 60 * 1000);

/** Rewards with switches: outage, per-operation gates, a lost response, and a
 *  hook run before every call (used to prove no transaction is open). */
function controllableRewards(base) {
  const calls = [];
  const control = {
    outage: false,
    gates: new Map(),        // op -> async () => void (awaited before the real call)
    loseResponse: new Set(), // op: the call succeeds, then the caller sees a transport error (once)
    onCall: null,
  };
  const wrap = (op) => async (args = {}) => {
    calls.push({ op, orderRef: args.orderRef ?? null, holdId: args.holdId ?? null,
      attempt: args.paymentAttemptRef ?? null, key: args.idempotencyKey ?? null });
    if (control.onCall) await control.onCall(op, args);
    if (control.outage) throw new RewardsUnavailableError(`injected outage (${op})`);
    const gate = control.gates.get(op);
    if (gate) await gate(args);
    const result = await base[op](args);
    if (control.loseResponse.has(op)) {
      control.loseResponse.delete(op);
      throw new RewardsUnavailableError(`injected lost response (${op})`);
    }
    return result;
  };
  return {
    kind: "test-controllable",
    balance: (m) => base.balance(m),
    reserve: wrap("reserve"),
    inspect: wrap("inspect"),
    attachPaymentAttempt: wrap("attachPaymentAttempt"),
    clearPaymentAttempt: wrap("clearPaymentAttempt"),
    redeem: wrap("redeem"),
    release: wrap("release"),
    reverse: wrap("reverse"),
    calls,
    control,
    reset() {
      calls.length = 0;
      control.outage = false;
      control.gates.clear();
      control.loseResponse.clear();
      control.onCall = null;
    },
  };
}

/** A gate that holds calls until opened (or failed). */
function gate() {
  let open; let fail;
  const opened = new Promise((resolve, reject) => { open = resolve; fail = reject; });
  let entered;
  const reached = new Promise((resolve) => { entered = resolve; });
  return { wait: async () => { entered(); await opened; }, reached, open: () => open(), fail: (e) => fail(e) };
}

describe("payment attempts, release and the Rewards hold (012), as restricted roles", { skip: SKIP }, () => {
  let owner; let apiPool; let workerPool;
  let base; let rewards; let provider;
  let apiFaults = null; let workerFaults = null; let paymentFaults = null;
  let api; let worker;

  function wire(pool, which, env = ENV) {
    const orders = new OrdersRepository(pool, rewards, env, {
      faults: (point) => (which === "api" ? apiFaults : workerFaults)?.(point) });
    const payments = new PaymentsRepository(pool, {
      provider, webhookSecret: SECRET, orders, rewards, env, faults: (point) => paymentFaults?.(point) });
    return { events: new EventsRepository(pool), orders, payments };
  }

  before(async () => {
    owner = new pg.Pool({ connectionString: OWNER_URL, max: 6 });
    apiPool = new pg.Pool({ connectionString: API_URL, max: 8, application_name: "pts-api" });
    workerPool = new pg.Pool({ connectionString: WORKER_URL, max: 8, application_name: "pts-worker" });
    base = createDevelopmentRewardsAdapter({ ...ENV, EVENTS_DEV_REWARDS_ADAPTER: "true", EVENTS_DEV_REWARDS_SEED_POINTS: "100000" });
    rewards = controllableRewards(base);
    provider = createDevelopmentPaymentProvider({ ...ENV, EVENTS_DEV_PAYMENTS: "true" });
    api = wire(apiPool, "api");
    worker = wire(workerPool, "worker");
  });
  after(async () => { await Promise.all([owner.end(), apiPool.end(), workerPool.end()]); });
  beforeEach(() => { rewards.reset(); apiFaults = null; workerFaults = null; paymentFaults = null; });

  const member = () => `dev:pts-${randomUUID()}`;

  async function published(allocation = 20) {
    const event = await api.events.createEvent(STAFF, {
      title: "Points Sync Test Event", description: "A test event.",
      venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
      startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
      timezone: "Europe/London", entryConditions: [],
      regularPence: 1200, minimumPence: 1000, allocation,
    }, { requestId: "t" });
    await api.events.transition(STAFF, event.id, "PUBLISHED", { requestId: "t" });
    return api.events.getForStaff(event.id);
  }

  async function reserved(m, { quantity = 2, requestedPoints = 800, event } = {}) {
    const ev = event ?? await published();
    const { order } = await api.orders.reserve({
      memberRef: m, eventId: ev.id, quantity, requestedPoints, pricingVersion: ev.pricingVersion,
      idempotencyKey: `pts-${randomUUID()}`, requestId: "t" });
    return { event: ev, order };
  }

  const row = async (orderId) => (await owner.query("select * from ticketing.orders where id = $1", [orderId])).rows[0];
  const held = async (eventId) => (await owner.query(
    "select held, committed from ticketing.event_inventory where event_id = $1", [eventId])).rows[0];
  const audits = async (orderId, action) => (await owner.query(
    "select count(*)::int as n from ticketing.audit_events where resource_ref = $1 and action = $2",
    [orderId, action])).rows[0].n;
  const hold = (m, orderId) => base.inspect({ memberRef: m, orderRef: orderId });
  const callsOf = (op, orderRef) => rewards.calls.filter((c) => c.op === op
    && (orderRef === undefined || c.orderRef === orderRef || c.key?.includes(orderRef)));
  const syncItems = async (orderId) => (await owner.query(
    "select dedupe_key, status, attempts, last_error from ticketing.outbox where order_id = $1 and kind = 'SYNC_POINTS_HOLD' order by created_at",
    [orderId])).rows;

  /** Work an order's queue as the worker, including delayed items. */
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

  /** Before every Rewards call: no transaction open on either role's
   *  connections, and the order and inventory rows can be locked at once. */
  function probeNoOpenTransactions(violations, { orderId, eventId }) {
    rewards.control.onCall = async (op) => {
      const { rows } = await owner.query(`
        select application_name, state, left(query, 120) as query
          from pg_stat_activity
         where datname = current_database() and application_name = any($1)
           and xact_start is not null and pid <> pg_backend_pid()
      `, [APP_NAMES]);
      if (rows.length > 0) violations.push({ op, open: rows });
      const client = await owner.connect();
      try {
        await client.query("begin");
        await client.query("set local lock_timeout = '200ms'");
        await client.query("select id from ticketing.orders where id = $1 for update", [orderId]);
        await client.query("select event_id from ticketing.event_inventory where event_id = $1 for update", [eventId]);
      } catch (error) {
        violations.push({ op, lock: error.message });
      } finally {
        await client.query("rollback").catch(() => {});
        client.release();
      }
    };
  }

  // ── No Rewards request inside a transaction ────────────────────────────────

  it("makes no Rewards request while any API or worker transaction or row lock is open, across attach, cancel, clear and release", async () => {
    const m = member();
    const { event, order } = await reserved(m);
    const violations = [];
    probeNoOpenTransactions(violations, { orderId: order.id, eventId: event.id });

    const intent = await api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    assert.ok(intent.clientSecret);
    provider.simulate(intent.paymentIntentId, "canceled");
    await webhook("payment_intent.canceled", intent.paymentIntentId);
    await drain(order.id);
    assert.equal((await row(order.id)).status, "RESERVED");
    const released = await api.orders.release(order.id, m, "PAYMENT_ABANDONED", { requestId: "t" });
    await drain(order.id);

    assert.deepEqual(violations, [], "a Rewards call was made with a transaction or lock open");
    for (const op of ["inspect", "attachPaymentAttempt", "clearPaymentAttempt", "release"]) {
      assert.ok(callsOf(op).length > 0, `the flow exercised ${op}`);
    }
    assert.equal(released.status, "RELEASED");
    assert.equal((await hold(m, order.id)).status, "RELEASED");
    assert.deepEqual(await held(event.id), { held: 0, committed: 0 });
  });

  it("a slow Rewards call blocks neither other buyers of the event nor other writers of the order", async () => {
    const m = member();
    const { event, order } = await reserved(m);
    const slow = gate();
    rewards.control.gates.set("attachPaymentAttempt", slow.wait);

    const paying = api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    await slow.reached;
    // Another buyer reserves on the same event while Rewards is stalled.
    const other = await reserved(member(), { quantity: 1, requestedPoints: 0, event });
    assert.equal(other.order.status, "RESERVED");
    // And the order row itself is not locked.
    const client = await owner.connect();
    try {
      await client.query("begin");
      await client.query("set local lock_timeout = '200ms'");
      await client.query("select id from ticketing.orders where id = $1 for update", [order.id]);
    } finally {
      await client.query("rollback");
      client.release();
    }
    slow.open();
    const intent = await paying;
    assert.ok(intent.clientSecret);
    assert.equal((await hold(m, order.id)).paymentAttemptRef, intent.paymentIntentId);
  });

  // ── Outage, lost responses, crashes ────────────────────────────────────────

  it("Rewards outage: the attempt is durable locally, no client secret is handed out, release is refused, and a retry converges on the SAME intent", async () => {
    const m = member();
    const { order } = await reserved(m);
    rewards.control.outage = true;
    await assert.rejects(api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" }),
      (e) => e.code === "points_sync_pending" && e.httpStatus === 503);
    const r = await row(order.id);
    assert.equal(r.status, "PENDING_PAYMENT");
    assert.ok(r.payment_attempt_ref);
    assert.ok(r.points_synced_generation < r.points_sync_generation);
    await assert.rejects(api.orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" }),
      (e) => e.code === "payment_in_flight");

    rewards.control.outage = false;
    const intent = await api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    assert.equal(intent.paymentIntentId, r.payment_attempt_ref, "the retry reuses the intent");
    assert.equal(intent.reused, true);
    const { rows } = await owner.query("select count(*)::int as n from ticketing.payment_intents where order_id = $1", [order.id]);
    assert.equal(rows[0].n, 1, "no second payable intent");
    assert.equal((await hold(m, order.id)).paymentAttemptRef, intent.paymentIntentId);
    assert.equal((await row(order.id)).points_synced_generation, (await row(order.id)).points_sync_generation);
  });

  it("an attach that succeeded in Rewards but lost its response is recognised on retry, not repeated", async () => {
    const m = member();
    const { order } = await reserved(m);
    rewards.control.loseResponse.add("attachPaymentAttempt");
    await assert.rejects(api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" }),
      (e) => e.code === "points_sync_pending");
    const attempt = (await row(order.id)).payment_attempt_ref;
    assert.equal((await hold(m, order.id)).paymentAttemptRef, attempt, "the effect happened in Rewards");

    await api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    assert.equal(callsOf("attachPaymentAttempt").length, 1, "the attach was not sent again");
    const r = await row(order.id);
    assert.equal(r.points_synced_generation, r.points_sync_generation);
  });

  it("a crash before the local commit leaves nothing behind; after it, durable work converges", async () => {
    const m = member();
    const { order } = await reserved(m);
    const before = await row(order.id);

    apiFaults = (point) => { if (point === "attach:before-commit") throw new Error("crash before commit"); };
    await assert.rejects(api.orders.attachPaymentAttempt(order.id, m, "att-crash", { requestId: "t" }), /crash before commit/);
    const untouched = await row(order.id);
    assert.equal(untouched.status, "RESERVED");
    assert.equal(untouched.points_sync_generation, before.points_sync_generation);
    assert.deepEqual(await syncItems(order.id), []);
    assert.equal(callsOf("attachPaymentAttempt").length, 0);
    assert.equal(await audits(order.id, "order.payment_attempt_opened"), 0);

    apiFaults = (point) => { if (point === "attach:after-commit") throw new Error("crash after commit"); };
    await assert.rejects(api.orders.attachPaymentAttempt(order.id, m, "att-crash", { requestId: "t" }), /crash after commit/);
    const committed = await row(order.id);
    assert.equal(committed.status, "PENDING_PAYMENT");
    assert.equal(committed.points_sync_generation, before.points_sync_generation + 1);
    assert.equal((await syncItems(order.id)).filter((i) => i.status === "PENDING").length, 1);
    assert.equal((await hold(m, order.id)).paymentAttemptRef, null, "Rewards not yet told");

    apiFaults = null;
    await drain(order.id);
    assert.equal((await hold(m, order.id)).paymentAttemptRef, "att-crash");
    const synced = await row(order.id);
    assert.equal(synced.points_synced_generation, synced.points_sync_generation);
    assert.ok((await syncItems(order.id)).every((i) => i.status === "DONE"));
  });

  it("a crash after the Rewards call, and one inside the recording transaction, converge without repeating the effect", async () => {
    const m = member();
    const { order } = await reserved(m);
    await api.orders.attachPaymentAttempt(order.id, m, "att-1", { requestId: "t" });
    assert.equal((await hold(m, order.id)).paymentAttemptRef, "att-1");

    let crashes = 0;
    apiFaults = (point) => { if (point === "sync:after-rewards" && crashes++ === 0) throw new Error("crash after Rewards"); };
    await assert.rejects(api.orders.clearPaymentAttempt(order.id, m, { requestId: "t" }), /crash after Rewards/);
    assert.equal((await hold(m, order.id)).paymentAttemptRef, null, "Rewards was cleared");
    const r = await row(order.id);
    assert.equal(r.status, "RESERVED");
    assert.ok(r.points_synced_generation < r.points_sync_generation, "not recorded");

    let recordCrashes = 0;
    workerFaults = (point) => {
      if (point === "sync:record-before-commit" && recordCrashes++ === 0) throw new Error("crash inside record");
    };
    const first = await worker.payments.drainOutbox({ orderId: order.id, now: LATER() });
    assert.equal(first[0].outcome, "retry");
    assert.ok((await row(order.id)).points_synced_generation < (await row(order.id)).points_sync_generation, "rolled back");
    await drain(order.id);
    const done = await row(order.id);
    assert.equal(done.points_synced_generation, done.points_sync_generation);
    assert.equal(callsOf("clearPaymentAttempt").length, 1, "the clear was sent once");
    assert.equal(await audits(order.id, "order.points_hold_synced"), 2, "attach + clear, each recorded once");
  });

  // ── Release ────────────────────────────────────────────────────────────────

  it("release returns the seat only after Rewards confirms the points, once, through an outage and a lost response; pricing stays frozen", async () => {
    const m = member();
    const { event, order } = await reserved(m, { quantity: 3, requestedPoints: 1200 });
    const pricing = await owner.query(
      "select regular_pence, minimum_pence, points_applied, discount_pence, payable_pence, quantity from ticketing.orders where id = $1",
      [order.id]);
    const lines = await owner.query("select * from ticketing.order_lines where order_id = $1 order by ordinal", [order.id]);
    const spendableBefore = (await base.balance(m)).spendable;

    rewards.control.outage = true;
    const pending = await api.orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" });
    assert.equal(pending.status, "RESERVED");
    assert.equal(pending.releaseRequested.reason, "CUSTOMER_CANCELLED");
    assert.deepEqual(await held(event.id), { held: 3, committed: 0 }, "seat kept while Rewards is unknown");
    await assert.rejects(api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" }),
      (e) => e.code === "release_in_progress");
    await assert.rejects(api.orders.attachPaymentAttempt(order.id, m, "att-late", { requestId: "t" }),
      (e) => e.code === "release_in_progress");

    rewards.control.outage = false;
    rewards.control.loseResponse.add("release");
    const firstPass = await worker.payments.drainOutbox({ orderId: order.id, now: LATER() });
    assert.equal(firstPass[0].outcome, "retry");
    assert.equal((await hold(m, order.id)).status, "RELEASED", "Rewards released");
    assert.equal((await row(order.id)).status, "RESERVED", "but the seat waits for confirmation");
    assert.deepEqual(await held(event.id), { held: 3, committed: 0 });

    await drain(order.id);
    const done = await row(order.id);
    assert.equal(done.status, "RELEASED");
    assert.equal(done.released_reason, "CUSTOMER_CANCELLED");
    assert.equal(done.points_hold_status, "RELEASED");
    assert.equal(done.release_requested_at, null);
    assert.deepEqual(await held(event.id), { held: 0, committed: 0 }, "seat returned exactly once");
    assert.equal(callsOf("release").length, 1, "release sent once; the retry saw it done");
    assert.equal(await audits(order.id, "order.released"), 1);
    assert.equal((await base.balance(m)).spendable, spendableBefore + 1200);

    // Retries return the original result; a different reason conflicts.
    assert.equal((await api.orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" })).status, "RELEASED");
    await assert.rejects(api.orders.release(order.id, m, "PAYMENT_FAILED", { requestId: "t" }),
      (e) => e.code === "release_reason_conflict");
    assert.equal(await audits(order.id, "order.released"), 1);
    assert.deepEqual(await held(event.id), { held: 0, committed: 0 });

    // Frozen pricing and append-only history.
    assert.deepEqual((await owner.query(
      "select regular_pence, minimum_pence, points_applied, discount_pence, payable_pence, quantity from ticketing.orders where id = $1",
      [order.id])).rows, pricing.rows);
    assert.deepEqual((await owner.query("select * from ticketing.order_lines where order_id = $1 order by ordinal", [order.id])).rows,
      lines.rows);
    await assert.rejects(apiPool.query("update ticketing.audit_events set reason = 'x' where resource_ref = $1", [order.id]));
    await assert.rejects(workerPool.query("delete from ticketing.audit_events where resource_ref = $1", [order.id]));
  });

  it("overlapping recovery attempts release the points and return the seat exactly once", async () => {
    const m = member();
    const { event, order } = await reserved(m);
    rewards.control.outage = true;
    await api.orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" });
    rewards.control.outage = false;

    const g = gate();
    let entered = 0;
    rewards.control.gates.set("release", async () => { entered += 1; await g.wait(); });
    const a = worker.orders.syncPointsHold({ orderId: order.id, memberRef: m, requestId: "a" });
    const b = worker.orders.syncPointsHold({ orderId: order.id, memberRef: m, requestId: "b" });
    while (entered < 2) await new Promise((r) => setTimeout(r, 10));
    g.open();
    const results = (await Promise.all([a, b])).map((r) => r.action).sort();
    assert.deepEqual(results, ["already_released", "released"]);
    assert.deepEqual(await held(event.id), { held: 0, committed: 0 });
    assert.equal(await audits(order.id, "order.released"), 1);
    assert.equal((await hold(m, order.id)).status, "RELEASED");
  });

  it("a worker that outlives its lease cannot overwrite the worker that took over", async () => {
    const m = member();
    const { order } = await reserved(m);
    rewards.control.outage = true;
    await api.orders.attachPaymentAttempt(order.id, m, "att-lease", { requestId: "t" });
    rewards.control.outage = false;

    const leaseEnv = { ...ENV, EVENTS_OUTBOX_LEASE_SECONDS: "1" };
    const workerA = wire(workerPool, "worker", leaseEnv);
    const workerB = wire(workerPool, "worker", leaseEnv);

    const stall = gate();
    let inspections = 0;
    rewards.control.gates.set("inspect", async () => {
      inspections += 1;
      if (inspections === 1) await stall.wait();
    });
    const aRun = workerA.payments.drainOutbox({ orderId: order.id });
    await stall.reached;
    await new Promise((r) => setTimeout(r, 1500));  // A's lease expires; A is NOT dead
    const bRun = await workerB.payments.drainOutbox({ orderId: order.id });
    assert.equal(bRun.length, 1);
    assert.equal(bRun[0].outcome, "done");

    // A resumes and fails. Its failure must not be recorded over B's success.
    stall.fail(new RewardsUnavailableError("A finally gives up"));
    const aResult = await aRun;
    assert.equal(aResult[0].outcome, "fenced");
    const [item] = await syncItems(order.id);
    assert.equal(item.status, "DONE");
    assert.equal(item.attempts, 0);
    assert.equal(item.last_error, null);
    assert.equal((await hold(m, order.id)).paymentAttemptRef, "att-lease");
  });

  it("a stale Rewards write from a superseded run is REFUSED, not merely corrected afterwards", async () => {
    // Until Rewards migration 016 the old run's attach landed, Rewards recorded
    // an attempt this order no longer had, and only a later verification put it
    // right — a window in which Rewards' own "no release while a payment is
    // open" guard was wrong in both directions. Now the decision itself carries
    // the generation, so the outdated write is refused where it arrives.
    const m = member();
    const { order } = await reserved(m);
    rewards.control.outage = true;
    await api.orders.attachPaymentAttempt(order.id, m, "att-stale", { requestId: "t" });  // generation 1, unsynced
    rewards.control.outage = false;

    const slow = gate();
    rewards.control.gates.set("attachPaymentAttempt", slow.wait);
    const oldRun = worker.orders.syncPointsHold({ orderId: order.id, memberRef: m, requestId: "old" });
    await slow.reached;                                       // old run inspected, its attach is in flight

    rewards.control.gates.delete("attachPaymentAttempt");
    const cleared = await api.orders.clearPaymentAttempt(order.id, m, { requestId: "t" });  // generation 2
    assert.equal(cleared.status, "RESERVED");
    assert.equal(cleared.pointsSync.pending, false);
    // Generation 2 needed no change at Rewards — and states itself anyway, so
    // the fence moves and nothing older can land afterwards.
    assert.equal((await hold(m, order.id)).sourceGeneration, 2);

    slow.open();                                              // the old attach lands AFTER that
    const oldResult = await oldRun;
    assert.equal(oldResult.action, "superseded");
    assert.equal((await hold(m, order.id)).paymentAttemptRef, null,
      "the cancelled attempt was never put back");

    await drain(order.id);
    assert.equal((await hold(m, order.id)).paymentAttemptRef, null);
    assert.equal((await row(order.id)).points_synced_generation, 2);
  });

  // ── Payment versus release ─────────────────────────────────────────────────

  it("payment success wins over a release that has not completed; the points are redeemed, not released", async () => {
    const m = member();
    const { event, order } = await reserved(m);
    const intent = await api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    provider.simulate(intent.paymentIntentId, "canceled");
    await webhook("payment_intent.canceled", intent.paymentIntentId);
    await drain(order.id);

    rewards.control.outage = true;
    await api.orders.release(order.id, m, "PAYMENT_ABANDONED", { requestId: "t" });  // pending
    rewards.control.outage = false;

    // A settlement arrives before the release completed (e.g. a provider success
    // found by reconciliation). Money moved: the seat is the customer's.
    const paid = await worker.orders.markPaid(order.id, m, "late-success", { requestId: "t" });
    assert.equal(paid.status, "PAID");
    assert.equal(paid.releaseRequested, null);
    assert.equal(paid.pointsHoldStatus, "REDEEMED");
    assert.equal(await audits(order.id, "order.release_request_superseded_by_payment"), 1);

    await drain(order.id);
    assert.equal(callsOf("release").length, 0, "the pending release never reached Rewards");
    assert.equal((await hold(m, order.id)).status, "REDEEMED");
    assert.deepEqual(await held(event.id), { held: 0, committed: 2 });
    assert.equal((await row(order.id)).status, "PAID");
  });

  it("a completed payment cannot be released, and a release cannot complete while a payment is live — even if the attempt column was cleared", async () => {
    const m = member();
    const { order } = await reserved(m);
    const intent = await api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });

    // Simulate a pre-012 crash window: attempt column cleared while the intent is live.
    await owner.query("update ticketing.orders set status = 'RESERVED', payment_attempt_ref = null where id = $1", [order.id]);
    await assert.rejects(api.orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" }),
      (e) => e.code === "payment_in_flight");
    await assert.rejects(apiPool.query(
      "update ticketing.orders set status = 'RELEASED', released_reason = 'CUSTOMER_CANCELLED', released_at = now() where id = $1",
      [order.id]), /live or succeeded payment/);
    // And a retry of createIntent repairs the attempt instead of creating a second intent.
    const again = await api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    assert.equal(again.paymentIntentId, intent.paymentIntentId);
    assert.equal((await row(order.id)).status, "PENDING_PAYMENT");

    provider.simulate(intent.paymentIntentId, "succeeded");
    await webhook("payment_intent.succeeded", intent.paymentIntentId, { amount_received: order.payablePence });
    await drain(order.id);
    await assert.rejects(api.orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" }),
      (e) => e.code === "already_paid");
  });

  it("a decline keeps the attempt open: clear and release are refused while the intent can still be paid", async () => {
    const m = member();
    const { order } = await reserved(m);
    const intent = await api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    provider.simulate(intent.paymentIntentId, "failed");
    await webhook("payment_intent.payment_failed", intent.paymentIntentId, { last_payment_error: { code: "card_declined" } });
    await assert.rejects(api.orders.clearPaymentAttempt(order.id, m, { requestId: "t" }),
      (e) => e.code === "payment_in_flight");
    await assert.rejects(api.orders.release(order.id, m, "PAYMENT_FAILED", { requestId: "t" }),
      (e) => e.code === "payment_in_flight");
    assert.equal((await hold(m, order.id)).paymentAttemptRef, intent.paymentIntentId);
  });

  // ── Idempotency and concurrency ────────────────────────────────────────────

  it("retries return the original result, and conflicting requests are refused", async () => {
    const m = member();
    const { order } = await reserved(m);
    const first = await api.orders.attachPaymentAttempt(order.id, m, "att-same", { requestId: "t" });
    const second = await api.orders.attachPaymentAttempt(order.id, m, "att-same", { requestId: "t" });
    assert.equal(second.paymentAttemptRef, first.paymentAttemptRef);
    assert.equal(second.pointsSync.generation, first.pointsSync.generation, "no second desired-state change");
    assert.equal(await audits(order.id, "order.payment_attempt_opened"), 1);

    await assert.rejects(api.orders.attachPaymentAttempt(order.id, m, "att-other", { requestId: "t" }),
      (e) => e.code === "payment_attempt_conflict");
    const stale = await api.orders.clearPaymentAttempt(order.id, m, { requestId: "t", paymentAttemptRef: "att-old" });
    assert.equal(stale.status, "PENDING_PAYMENT", "a clear for a replaced attempt is a no-op");
    assert.equal(stale.paymentAttemptRef, "att-same");

    // A clear repeated after a real provider cancellation returns the order.
    const m2 = member();
    const { order: o2 } = await reserved(m2);
    const intent = await api.payments.createIntent({ orderId: o2.id, memberRef: m2, requestId: "t" });
    provider.simulate(intent.paymentIntentId, "canceled");
    await webhook("payment_intent.canceled", intent.paymentIntentId);
    await drain(o2.id);
    const replay = await api.orders.clearPaymentAttempt(o2.id, m2, { requestId: "t", paymentAttemptRef: intent.paymentIntentId });
    assert.equal(replay.status, "RESERVED");
    assert.equal(await audits(o2.id, "order.payment_attempt_cleared"), 1);
  });

  it("concurrent attaches, clears and releases never leave a released order with an attempt, or inventory returned twice", async () => {
    for (let round = 0; round < 5; round += 1) {
      const m = member();
      const { event, order } = await reserved(m);
      const results = await Promise.allSettled([
        api.orders.attachPaymentAttempt(order.id, m, "att-a", { requestId: "t" }),
        api.orders.attachPaymentAttempt(order.id, m, "att-b", { requestId: "t" }),
        api.orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" }),
        worker.orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" }),
      ]);
      await drain(order.id);
      const r = await row(order.id);
      const inv = await held(event.id);
      const rejectedCodes = results.filter((x) => x.status === "rejected").map((x) => x.reason.code);
      assert.ok(rejectedCodes.every((c) => ["payment_attempt_conflict", "payment_in_flight", "release_in_progress",
        "order_not_payable"].includes(c)), `unexpected refusal: ${rejectedCodes}`);
      if (r.status === "RELEASED") {
        assert.equal(r.payment_attempt_ref, null);
        assert.deepEqual(inv, { held: 0, committed: 0 });
        assert.equal(await audits(order.id, "order.released"), 1);
        assert.equal((await hold(m, order.id)).status, "RELEASED");
      } else {
        assert.equal(r.status, "PENDING_PAYMENT");
        assert.ok(["att-a", "att-b"].includes(r.payment_attempt_ref));
        assert.deepEqual(inv, { held: 2, committed: 0 });
        assert.equal((await hold(m, order.id)).paymentAttemptRef, r.payment_attempt_ref);
      }
    }
  });

  it("concurrent payment starts create one intent and hand out the same one", async () => {
    const m = member();
    const { order } = await reserved(m);
    const results = await Promise.allSettled(Array.from({ length: 5 },
      () => api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" })));
    const ok = results.filter((r) => r.status === "fulfilled").map((r) => r.value.paymentIntentId);
    assert.ok(ok.length >= 1);
    assert.equal(new Set(ok).size, 1);
    const { rows } = await owner.query(
      "select count(*)::int as n from ticketing.payment_intents where order_id = $1", [order.id]);
    assert.equal(rows[0].n, 1);
  });

  // ── Late holds ─────────────────────────────────────────────────────────────

  it("a points hold that lands after the release looked is found and given back; the seat is not returned twice", async () => {
    const m = member();
    const event = await published();
    const spendableBefore = (await base.balance(m)).spendable;
    const slow = gate();
    rewards.control.gates.set("reserve", slow.wait);
    const reserving = api.orders.reserve({
      memberRef: m, eventId: event.id, quantity: 2, requestedPoints: 800, pricingVersion: event.pricingVersion,
      idempotencyKey: `pts-${randomUUID()}`, requestId: "t" }).catch((e) => e);
    await slow.reached;
    const { rows } = await owner.query("select id from ticketing.orders where member_ref = $1", [m]);
    const orderId = rows[0].id;

    const released = await api.orders.release(orderId, m, "CUSTOMER_CANCELLED", { requestId: "t" });
    assert.equal(released.status, "RELEASED", "Rewards knew of no hold, so the release completed");
    assert.deepEqual(await held(event.id), { held: 0, committed: 0 });

    slow.open();                                               // the reserve lands in Rewards now
    const outcome = await reserving;
    assert.equal(outcome.code, "order_released");
    assert.equal((await hold(m, orderId)).status, "HELD", "a hold for a released order exists");

    await drain(orderId);
    assert.equal((await hold(m, orderId)).status, "RELEASED", "the verification gave it back");
    const r = await row(orderId);
    assert.equal(r.points_hold_status, "RELEASED");
    assert.equal((await base.balance(m)).spendable, spendableBefore);
    assert.deepEqual(await held(event.id), { held: 0, committed: 0 }, "inventory unchanged by the verification");
  });

  it("a hold whose taker died after Rewards accepted it, while the order was being released, is still given back", async () => {
    // The process taking the hold dies between Rewards accepting `reserve` and
    // recording it, so nothing on that path ever looks again. Only the release's
    // own delayed verification can find this hold.
    const m = member();
    const event = await published();
    const spendableBefore = (await base.balance(m)).spendable;
    const slow = gate();
    rewards.control.gates.set("reserve", slow.wait);
    apiFaults = (point) => { if (point === "hold:after-reserve") throw new Error("process died after reserve"); };
    const reserving = api.orders.reserve({
      memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 400, pricingVersion: event.pricingVersion,
      idempotencyKey: `pts-${randomUUID()}`, requestId: "t" }).catch((e) => e);
    await slow.reached;
    const orderId = (await owner.query("select id from ticketing.orders where member_ref = $1", [m])).rows[0].id;

    const released = await worker.orders.release(orderId, m, "CUSTOMER_CANCELLED", { requestId: "t" });
    assert.equal(released.status, "RELEASED");
    slow.open();
    assert.match(String((await reserving).message), /process died after reserve|could not confirm/);
    assert.equal((await hold(m, orderId)).status, "HELD", "stranded unless something looks again");
    const beforeDrain = (await owner.query(
      "select count(*)::int as n from ticketing.outbox where order_id = $1 and dedupe_key like 'points-verify-released:%'",
      [orderId])).rows[0].n;
    assert.equal(beforeDrain, 1, "the release queued its verification");

    apiFaults = null;
    await drain(orderId);
    assert.equal((await hold(m, orderId)).status, "RELEASED");
    assert.equal((await base.balance(m)).spendable, spendableBefore);
    assert.deepEqual(await held(event.id), { held: 0, committed: 0 });
  });
});
