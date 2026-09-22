// Settlement and the recovery worker, run AS THE RESTRICTED ROLES.
//
// Every repository under test connects through a LOGIN role that is a member of
// ticketing_api or ticketing_worker (local/bin/06-runtime-roles.sh) — not
// superuser, not the table owner. The owner connection is used only to create
// fixtures a test cannot reach through the service (and says so where it does).
//
// What this proves, against real PostgreSQL:
//   * the booking service and the worker can do their whole job with exactly
//     the privileges the migrations grant — reserve, pay, settle, redeem,
//     complete a hold, reconcile, issue, deliver;
//   * the worker cannot do what it has no business doing;
//   * settlement holds NO row lock and NO open transaction while it calls
//     Rewards (migration 008), and a Rewards outage mid-settlement leaves a
//     visible, resumable PAID/HELD state that issuance refuses.
//
// Uses the DEVELOPMENT payment provider and Rewards adapter: this is evidence
// about database privileges and transaction boundaries, not about Stripe.
//
// Requires:
//   TEST_DATABASE_URL          owner connection (fixtures, migrations)
//   TEST_API_DATABASE_URL      postgresql://ticketing_api_local@…/events_ticketing_test
//   TEST_WORKER_DATABASE_URL   postgresql://ticketing_worker_local@…/events_ticketing_test

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { EventsRepository } from "../src/repository.js";
import { OrdersRepository } from "../src/orders.js";
import { PaymentsRepository } from "../src/payments.js";
import { TicketsRepository } from "../src/tickets.js";
import { createTicketSigner } from "../src/ticket-credentials.js";
import { createDevelopmentMailCapture } from "../src/ticket-mail.js";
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

describe("restricted database roles", { skip: SKIP }, () => {
  let owner; let apiPool; let workerPool;
  let rewards; let provider; let signer; let mailer;
  let api; let worker;

  /** Build the service's repositories on a pool, as index.js / worker.js do. */
  function wire(pool, rewardsSeam = rewards) {
    const orders = new OrdersRepository(pool, rewardsSeam, ENV);
    const tickets = new TicketsRepository(pool, { signer, rewards: rewardsSeam, mailer, env: ENV });
    const payments = new PaymentsRepository(pool, {
      provider, webhookSecret: SECRET, orders, rewards: rewardsSeam, tickets, env: ENV });
    return { events: new EventsRepository(pool), orders, tickets, payments };
  }

  before(async () => {
    owner = new pg.Pool({ connectionString: OWNER_URL, max: 4 });
    apiPool = new pg.Pool({ connectionString: API_URL, max: 6, application_name: "roles-test-api" });
    workerPool = new pg.Pool({ connectionString: WORKER_URL, max: 6, application_name: "roles-test-worker" });
    rewards = createDevelopmentRewardsAdapter({ ...ENV, EVENTS_DEV_REWARDS_ADAPTER: "true", EVENTS_DEV_REWARDS_SEED_POINTS: "5000" });
    provider = createDevelopmentPaymentProvider({ ...ENV, EVENTS_DEV_PAYMENTS: "true" });
    signer = createTicketSigner(generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .privateKey.export({ type: "pkcs8", format: "pem" }));
    mailer = createDevelopmentMailCapture({ directory: mkdtempSync(join(tmpdir(), "accqui-roles-mail-")) });
    api = wire(apiPool);
    worker = wire(workerPool);
  });
  after(async () => { await Promise.all([owner.end(), apiPool.end(), workerPool.end()]); });

  const member = () => `dev:roles-${randomUUID()}`;

  async function published() {
    const event = await api.events.createEvent(STAFF, {
      title: "Roles Test Event", description: "A test event.",
      venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
      startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
      timezone: "Europe/London", entryConditions: [],
      regularPence: 1200, minimumPence: 1000, allocation: 20,
    }, { requestId: "t" });
    await api.events.transition(STAFF, event.id, "PUBLISHED", { requestId: "t" });
    return api.events.getForStaff(event.id);
  }

  async function reserve(m, { quantity = 2, requestedPoints = 800, service = api } = {}) {
    const event = await published();
    try {
      const { order } = await service.orders.reserve({
        memberRef: m, eventId: event.id, quantity, requestedPoints, pricingVersion: event.pricingVersion,
        idempotencyKey: `roles-${randomUUID()}`, requestId: "t",
        // Written by the API role in the same transaction as the order, and
        // read later by the WORKER role to address the delivery — which is part
        // of what this least-privilege journey proves.
        deliveryEmail: `roles-${randomUUID().slice(0, 8)}@example.test` });
      return { event, order };
    } catch (error) {
      // With Rewards down, reserve tells the customer the discount is not yet
      // confirmed AFTER the order and its completion item were committed. The
      // order is durable; read it back (as the API role) to continue.
      const { rows } = await apiPool.query(
        "select id from ticketing.orders where member_ref = $1 and event_id = $2", [m, event.id]);
      if (rows.length !== 1) throw error;
      return { event, order: await service.orders.get(rows[0].id, m), refusal: error };
    }
  }

  function signed(type, intentId, extra) {
    const body = { id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`, type,
      created: Math.floor(Date.now() / 1000), data: { object: { id: intentId, ...extra } } };
    const raw = Buffer.from(JSON.stringify(body));
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", SECRET).update(Buffer.concat([Buffer.from(`${t}.`), raw])).digest("hex");
    return { rawBody: raw, signatureHeader: `t=${t},v1=${v1}` };
  }

  /** Reserve and pay through the API role; settlement is left to the worker. */
  async function paidByWebhook(m, options) {
    const { event, order } = await reserve(m, options);
    const intent = await api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    const result = await api.payments.handleWebhook(signed("payment_intent.succeeded", intent.paymentIntentId,
      { amount_received: order.payablePence }));
    assert.equal(result.action, "settle_enqueued");
    return { event, order };
  }

  const later = () => new Date(Date.now() + 3_600_000);
  const row = async (sql, params) => (await owner.query(sql, params)).rows[0];

  describe("the roles are what they claim to be", () => {
    it("connects as non-superuser login roles that own nothing", async () => {
      for (const [pool, expectedParent] of [[apiPool, "ticketing_api"], [workerPool, "ticketing_worker"]]) {
        const { rows } = await pool.query(`
          select current_user as who, r.rolsuper, r.rolbypassrls,
                 pg_has_role(current_user, $1, 'member') as member,
                 (select count(*)::int from pg_tables where schemaname = 'ticketing' and tableowner = current_user) as owned
            from pg_roles r where r.rolname = current_user`, [expectedParent]);
        assert.equal(rows[0].rolsuper, false, rows[0].who);
        assert.equal(rows[0].rolbypassrls, false, rows[0].who);
        assert.equal(rows[0].member, true, `${rows[0].who} is a member of ${expectedParent}`);
        assert.equal(rows[0].owned, 0, `${rows[0].who} owns no ticketing table`);
      }
      const other = await workerPool.query("select pg_has_role(current_user, 'ticketing_api', 'member') as m");
      assert.equal(other.rows[0].m, false, "the worker is not the API");
    });
  });

  describe("the whole journey with least privilege", () => {
    it("reserves and takes payment as the API, and settles, redeems, issues and delivers as the worker", async () => {
      const m = member();
      const { event, order } = await paidByWebhook(m);

      const first = await worker.payments.drainOutbox({ orderId: order.id });
      assert.deepEqual(first.map((p) => [p.kind, p.outcome]), [["SETTLE_ORDER", "done"]], JSON.stringify(first));
      const second = await worker.payments.drainOutbox({ orderId: order.id, now: later() });
      assert.deepEqual(second.map((p) => [p.kind, p.outcome]), [["ISSUE_TICKETS", "done"]], JSON.stringify(second));
      const third = await worker.payments.drainOutbox({ orderId: order.id, now: later() });
      assert.deepEqual(third.map((p) => [p.kind, p.outcome]), [["DELIVER_TICKETS", "done"]], JSON.stringify(third));

      const settled = await row(
        "select status, points_hold_status, fulfilment_status from ticketing.orders where id = $1", [order.id]);
      assert.deepEqual(settled, { status: "PAID", points_hold_status: "REDEEMED", fulfilment_status: "ISSUED" });
      assert.deepEqual(await row("select held, committed from ticketing.event_inventory where event_id = $1", [event.id]),
        { held: 0, committed: 2 });
      assert.equal((await api.tickets.getForOrder(order.id, m)).tickets.length, 2, "the API role reads them back");
      assert.equal((await row("select status from ticketing.ticket_deliveries where order_id = $1", [order.id])).status, "CAPTURED");
      const hold = await rewards.inspect({ memberRef: m, orderRef: order.id });
      assert.equal(hold.status, "REDEEMED");
    });

    it("completes a points hold whose inline attempt failed, as the worker", async () => {
      const m = member();
      const down = { ...rewards, reserve: async () => { throw new RewardsUnavailableError("Rewards is down"); } };
      const apiWhileDown = wire(apiPool, down);
      const { order } = await reserve(m, { service: apiWhileDown });
      assert.equal(order.pointsHoldStatus, "PENDING");

      const done = await worker.payments.drainOutbox({ orderId: order.id, now: later() });
      assert.ok(done.some((p) => p.kind === "COMPLETE_POINTS_HOLD" && p.outcome === "done"), JSON.stringify(done));
      assert.equal((await row("select points_hold_status from ticketing.orders where id = $1", [order.id])).points_hold_status, "HELD");
    });

    it("reconciles and releases an order whose points were never held, as the worker", async () => {
      const m = member();
      const down = { ...rewards, reserve: async () => { throw new RewardsUnavailableError("Rewards is down"); } };
      const { event, order } = await reserve(m, { service: wire(apiPool, down) });
      // FIXTURE via the owner: skip straight to reconciliation, which is what
      // twelve failed completion attempts would have enqueued.
      await owner.query("update ticketing.outbox set status = 'DONE', completed_at = now() where order_id = $1", [order.id]);
      await owner.query(`insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
        values ('RECONCILE_POINTS_HOLD', $1, $2, $3)`, [order.id, `reconcile:${order.id}`, JSON.stringify({ memberRef: m })]);

      const done = await worker.payments.drainOutbox({ orderId: order.id, now: later() });
      assert.ok(done.some((p) => p.kind === "RECONCILE_POINTS_HOLD" && p.outcome === "done"), JSON.stringify(done));
      assert.equal((await row("select status from ticketing.orders where id = $1", [order.id])).status, "RELEASED");
      assert.deepEqual(await row("select held, committed from ticketing.event_inventory where event_id = $1", [event.id]),
        { held: 0, committed: 0 });
    });

    it("clears a cancelled payment attempt as the worker, keeping the seat and the points", async () => {
      // A DECLINE no longer clears the attempt (the intent stays payable); a
      // provider-confirmed CANCELLATION does, via the same outbox item.
      const m = member();
      const { order } = await reserve(m);
      const intent = await api.payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      await provider.cancelPaymentIntent(intent.paymentIntentId);
      await api.payments.handleWebhook(signed("payment_intent.canceled", intent.paymentIntentId, {}));
      const done = await worker.payments.drainOutbox({ orderId: order.id, now: later() });
      assert.ok(done.some((p) => p.kind === "RELEASE_POINTS_HOLD" && p.outcome === "done"), JSON.stringify(done));
      assert.deepEqual(await row("select status, points_hold_status from ticketing.orders where id = $1", [order.id]),
        { status: "RESERVED", points_hold_status: "HELD" });
    });
  });

  describe("what the worker may not do", () => {
    const denied = async (sql, params = []) => assert.rejects(workerPool.query(sql, params),
      (e) => e.code === "42501", `expected permission denied: ${sql}`);

    it("cannot administer events, take reservations or write the payment record", async () => {
      const m = member();
      const { event, order } = await reserve(m, { requestedPoints: 0 });
      await denied("update ticketing.events set title = 'x' where id = $1", [event.id]);
      await denied("update ticketing.event_inventory set allocation = 1000 where event_id = $1", [event.id]);
      await denied(`insert into ticketing.orders (id) values ($1)`, [randomUUID()]);
      await denied("insert into ticketing.order_lines (order_id, ordinal) values ($1, 9)", [order.id]);
      await denied("insert into ticketing.order_reservation_requests (member_ref) values ('x')");
      await denied("insert into ticketing.payment_events (provider_event_id, event_type) values ('e','t')");
      await denied("update ticketing.payment_intents set status = 'SUCCEEDED' where order_id = $1", [order.id]);
      await denied("insert into ticketing.payment_intents (order_id, provider_intent_id, amount_pence) values ($1, 'pi_x', 1)", [order.id]);
    });

    it("cannot rewrite frozen prices, delete history or edit issued tickets", async () => {
      const m = member();
      const { order } = await reserve(m, { requestedPoints: 0 });
      await denied("update ticketing.orders set payable_pence = 1, member_ref = 'dev:thief' where id = $1", [order.id]);
      await denied("update ticketing.orders set event_id = event_id where id = $1", [order.id]);
      await denied("delete from ticketing.orders where id = $1", [order.id]);
      await denied("delete from ticketing.outbox where order_id = $1", [order.id]);
      await denied("update ticketing.outbox set payload = '{}' where order_id = $1", [order.id]);
      await denied("delete from ticketing.audit_events where resource_ref = $1", [order.id]);
      await denied("update ticketing.tickets set member_ref = 'dev:thief'");
      await denied("delete from ticketing.tickets");
      await denied("update ticketing.ticket_signing_keys set trust_domain = 'DEVELOPMENT'");
      // 017 and 018 are insert-only records of what a person decided.
      await denied("update ticketing.ticket_entry_revocations set note = 'x'");
      await denied("delete from ticketing.ticket_entry_revocations");
      await denied("update ticketing.attention_acknowledgements set note = 'x'");
      await denied("delete from ticketing.attention_acknowledgements");
    });
  });

  describe("settlement does not hold a lock while it calls Rewards", () => {
    it("leaves the order and inventory rows unlocked, with no open transaction, during redeem", async () => {
      const m = member();
      const { event, order } = await paidByWebhook(m);
      const observations = [];
      const probing = {
        ...rewards,
        redeem: async (args) => {
          // While Rewards is "being called", another session tries to lock the
          // same rows WITHOUT waiting. Before 008 this failed with 55P03.
          const probe = await owner.connect();
          try {
            await probe.query("begin");
            await probe.query("set local lock_timeout = '100ms'");
            const locked = [];
            for (const [sql, param] of [
              ["select id from ticketing.orders where id = $1 for update nowait", order.id],
              ["select event_id from ticketing.event_inventory where event_id = $1 for update nowait", event.id],
            ]) {
              try { await probe.query(sql, [param]); locked.push("free"); } catch (e) { locked.push(e.code); }
            }
            await probe.query("rollback");
            const idle = await probe.query(`select count(*)::int as n from pg_stat_activity
              where application_name = 'roles-test-worker' and state like 'idle in transaction%'`);
            observations.push({ locked, idleInTransaction: idle.rows[0].n });
          } finally {
            probe.release();
          }
          return rewards.redeem(args);
        },
      };
      const probedWorker = wire(workerPool, probing);
      const done = await probedWorker.payments.drainOutbox({ orderId: order.id });
      assert.ok(done.some((p) => p.kind === "SETTLE_ORDER" && p.outcome === "done"), JSON.stringify(done));
      assert.deepEqual(observations, [{ locked: ["free", "free"], idleInTransaction: 0 }]);
      assert.equal((await row("select points_hold_status from ticketing.orders where id = $1", [order.id])).points_hold_status, "REDEEMED");
    });

    it("survives a Rewards outage mid-settlement: PAID and HELD, no tickets, then resumes once", async () => {
      const m = member();
      const { event, order } = await paidByWebhook(m);
      const outage = { ...rewards, redeem: async () => { throw new RewardsUnavailableError("Rewards is down"); } };

      const failed = await wire(workerPool, outage).payments.drainOutbox({ orderId: order.id });
      assert.deepEqual(failed.map((p) => [p.kind, p.outcome]), [["SETTLE_ORDER", "retry"]]);
      assert.deepEqual(await row("select status, points_hold_status, fulfilment_status from ticketing.orders where id = $1", [order.id]),
        { status: "PAID", points_hold_status: "HELD", fulfilment_status: "PENDING" },
        "the seat is committed and the redemption is visibly owed");
      assert.deepEqual(await row("select held, committed from ticketing.event_inventory where event_id = $1", [event.id]),
        { held: 0, committed: 2 });
      assert.equal((await row("select count(*)::int as n from ticketing.outbox where order_id = $1 and kind = 'ISSUE_TICKETS'", [order.id])).n, 0,
        "issuance is not even queued while redemption is owed");
      await assert.rejects(worker.tickets.issueForOrder({ orderId: order.id }), (e) => e.code === "points_unconfirmed");

      const resumed = await worker.payments.drainOutbox({ orderId: order.id, now: later() });
      assert.deepEqual(resumed.map((p) => [p.kind, p.outcome]), [["SETTLE_ORDER", "done"]]);
      assert.equal((await row("select points_hold_status from ticketing.orders where id = $1", [order.id])).points_hold_status, "REDEEMED");
      assert.deepEqual(await row("select held, committed from ticketing.event_inventory where event_id = $1", [event.id]),
        { held: 0, committed: 2 }, "the replay did not commit the seats twice");
      const issued = await worker.payments.drainOutbox({ orderId: order.id, now: later() });
      assert.ok(issued.some((p) => p.kind === "ISSUE_TICKETS" && p.outcome === "done"));
    });

    it("refuses to un-redeem, to redeem an unpaid order, or to issue a HELD order in the database", async () => {
      const m = member();
      const { order } = await paidByWebhook(m);
      await worker.payments.drainOutbox({ orderId: order.id });
      await assert.rejects(owner.query("update ticketing.orders set points_hold_status = 'HELD' where id = $1", [order.id]),
        /redeemed points hold cannot change/);

      const unpaid = await reserve(member());
      await assert.rejects(owner.query("update ticketing.orders set points_hold_status = 'REDEEMED' where id = $1", [unpaid.order.id]),
        /orders_redeemed_only_when_paid/);

      const owed = await paidByWebhook(member());
      const outage = { ...rewards, redeem: async () => { throw new RewardsUnavailableError("down"); } };
      await wire(workerPool, outage).payments.drainOutbox({ orderId: owed.order.id });
      await worker.tickets.registerSigningKey();
      const facts = await row(`select o.points_hold_ref, p.id as intent from ticketing.orders o
        join ticketing.payment_intents p on p.order_id = o.id and p.status = 'SUCCEEDED' where o.id = $1`, [owed.order.id]);
      await assert.rejects(owner.query(`insert into ticketing.ticket_issuances
          (order_id, payment_intent_id, points_redemption_ref, points_redeemed, trust_domain, key_id, ticket_count)
        values ($1, $2, $3, 800, 'DEVELOPMENT', $4, 2)`, [owed.order.id, facts.intent, facts.points_hold_ref, signer.keyId]),
      /RECORDED/);
    });
  });
});
