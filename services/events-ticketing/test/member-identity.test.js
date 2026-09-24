// Customer identity: who owns an order, and how this service knows.
//
// Driven through the REAL HTTP API, as the restricted roles, against real
// PostgreSQL. Rewards is a controllable stand-in that answers the SAME contract
// the real service answers — resolution returns `accqui:<member id>`, and every
// refusal carries the code the real routes return. The behaviour against the
// actual local Rewards routes is proved separately in
// accqui-mobile's `event-points-service-routes.integration` suite and in the
// live demonstration recorded in the handoff.
//
// What this proves:
//   * an order, its points hold and its tickets all belong to ONE member, named
//     by the identity authority and never by the caller;
//   * an invalid session, an expired one and an identity authority that cannot
//     be reached are three different answers — and none of them is a fall back
//     to a development identity;
//   * a session that cannot be mapped to a member creates nothing;
//   * one member cannot see or touch another's order or tickets;
//   * settlement and recovery continue after the customer's session has gone.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import pg from "pg";
import { createHttpServer } from "../src/api.js";
import { OrdersRepository } from "../src/orders.js";
import { PaymentsRepository } from "../src/payments.js";
import { createTicketSigner } from "../src/ticket-credentials.js";
import { TicketsRepository } from "../src/tickets.js";
import { createDevelopmentPaymentProvider } from "../src/stripe.js";
import { createDevelopmentRewardsAdapter, RewardsRefusedError, RewardsUnavailableError } from "../src/rewards-adapter.js";
import { createRewardsMemberAuthorizer, resolveMemberAuthorizer } from "../src/authorization.js";

const OWNER_URL = process.env.TEST_DATABASE_URL;
const API_URL = process.env.TEST_API_DATABASE_URL;
const WORKER_URL = process.env.TEST_WORKER_DATABASE_URL;
const SKIP = (!OWNER_URL || !API_URL || !WORKER_URL)
  && "TEST_DATABASE_URL, TEST_API_DATABASE_URL and TEST_WORKER_DATABASE_URL must all be set";

const ENV = { NODE_ENV: "test" };
const SECRET = "whsec_test_secret";
const STAFF_TOKEN = "staff-token-for-member-identity-tests";

describe("customer identity", { skip: SKIP }, () => {
  let owner; let apiPool; let workerPool;
  let base; let rewards; let provider; let server; let origin;
  /** The recovery worker: a separate process, with no customer session at all. */
  let worker; let signer;

  /** Sessions this stand-in knows about, and what Rewards would answer. */
  const sessions = new Map();
  const control = { unavailable: false, answerWithoutMember: false };

  function rewardsStub(inner) {
    return {
      ...inner,
      kind: "test-rewards",
      /** The contract of POST /v1/service/events/members/resolve. */
      async resolveMember({ memberToken }) {
        if (control.unavailable) {
          throw new RewardsUnavailableError("The Rewards service could not be reached");
        }
        if (!memberToken) {
          throw new RewardsRefusedError("A signed-in customer session is required", "customer_session_required");
        }
        const session = sessions.get(memberToken);
        if (!session) {
          throw new RewardsRefusedError("That session is not valid", "customer_session_invalid");
        }
        if (session.expired) {
          throw new RewardsRefusedError("That session has expired", "customer_session_expired");
        }
        if (session.suspended) {
          throw new RewardsRefusedError("This account is not available", "account_unavailable");
        }
        // What the real Rewards route answers for a verified sign-in with no
        // member yet (event-points-routes.ts: lookup, never create).
        if (session.setupRequired) {
          throw new RewardsRefusedError("No Accqui member for this sign-in yet", "account_setup_required");
        }
        // "The identity is fine but no member could be established." Nothing may
        // be created on a guess.
        if (control.answerWithoutMember || session.unmapped) return { memberRef: null };
        return { memberRef: `accqui:${session.memberId}` };
      },
      async reserve(args) {
        // The real service refuses to spend without the customer's live session.
        if (!args.memberToken) {
          throw new RewardsRefusedError(
            "A signed-in customer session is required to spend points", "customer_session_required");
        }
        const session = sessions.get(args.memberToken);
        if (!session || session.expired) {
          throw new RewardsRefusedError("That session is not valid", "customer_session_invalid");
        }
        return inner.reserve(args);
      },
    };
  }

  const signIn = ({ memberId = randomUUID(), ...rest } = {}) => {
    const token = `session-${randomUUID()}`;
    sessions.set(token, { memberId, ...rest });
    return { token, memberRef: `accqui:${memberId}`, memberId };
  };

  before(async () => {
    owner = new pg.Pool({ connectionString: OWNER_URL, max: 6 });
    apiPool = new pg.Pool({ connectionString: API_URL, max: 8, application_name: "id-api" });
    workerPool = new pg.Pool({ connectionString: WORKER_URL, max: 8, application_name: "id-worker" });
    base = createDevelopmentRewardsAdapter({
      ...ENV, EVENTS_DEV_REWARDS_ADAPTER: "true", EVENTS_DEV_REWARDS_SEED_POINTS: "100000" });
    rewards = rewardsStub(base);
    provider = createDevelopmentPaymentProvider({ ...ENV, EVENTS_DEV_PAYMENTS: "true" });

    // Checkout refuses to charge for an order it cannot fulfil, so a harness
    // that takes payments must configure an issuer — exactly as a real
    // deployment now must.
    signer = createTicketSigner(generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .privateKey.export({ type: "pkcs8", format: "pem" }));

    server = createHttpServer({
      pool: apiPool,
      ticketSigner: signer,
      authorizer: {
        kind: "test-staff",
        async authorize(headers) {
          if (headers.authorization !== `Bearer ${STAFF_TOKEN}`) throw new Error("no");
          return { kind: "STAFF", ref: "dev:tester", scope: "accqui", source: "development" };
        },
      },
      // THE REAL ONE. Identity comes from the authority, never from a header.
      memberAuthorizer: createRewardsMemberAuthorizer(rewards),
      rewards,
      paymentProvider: provider,
      webhookSecret: SECRET,
      env: ENV,
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${server.address().port}`;

    const workerOrders = new OrdersRepository(workerPool, rewards, ENV);
    worker = new PaymentsRepository(workerPool, {
      provider, webhookSecret: SECRET, orders: workerOrders, rewards, env: ENV,
      tickets: new TicketsRepository(workerPool, { signer, rewards, env: ENV }) });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await Promise.all([owner.end(), apiPool.end(), workerPool.end()]);
  });

  beforeEach(() => { control.unavailable = false; control.answerWithoutMember = false; });

  async function call(method, path, { token, staff, body, key } = {}) {
    const response = await fetch(origin + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(staff ? { authorization: `Bearer ${STAFF_TOKEN}` } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(key ? { "idempotency-key": key } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json().catch(() => null);
    return { http: response.status, code: payload?.code, body: payload };
  }

  async function published(allocation = 10) {
    const created = await call("POST", "/v1/staff/events", { staff: true, body: {
      title: "Identity Test Event", description: "A test event.", venueName: "Test Venue",
      venueAddress: "1 Test Street", venueCity: "Leicester",
      startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
      timezone: "Europe/London", entryConditions: [],
      regularPence: 1200, minimumPence: 1000, allocation } });
    assert.equal(created.http, 201, JSON.stringify(created.body));
    const moved = await call("POST", `/v1/staff/events/${created.body.id}/transitions`,
      { staff: true, body: { to: "PUBLISHED" } });
    assert.equal(moved.http, 200, JSON.stringify(moved.body));
    // Read it back by id: the public list is bounded, and this suite shares a
    // database with every other one.
    const view = await call("GET", `/v1/staff/events/${created.body.id}`, { staff: true });
    assert.equal(view.http, 200, JSON.stringify(view.body));
    return view.body;
  }

  const order = async (id) => (await owner.query(
    "select * from ticketing.orders where id = $1", [id])).rows[0];

  async function ordered(session, { quantity = 1, requestedPoints = 400 } = {}) {
    const event = await published();
    const made = await call("POST", "/v1/orders", {
      token: session.token, key: `id-${randomUUID()}`,
      body: { eventId: event.id, quantity, requestedPoints, pricingVersion: event.pricingVersion } });
    assert.equal(made.http, 201, JSON.stringify(made.body));
    return { event, order: made.body };
  }

  function webhook(type, intentId, extra = {}) {
    const body = { id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`, type,
      created: Math.floor(Date.now() / 1000), data: { object: { id: intentId, ...extra } } };
    const raw = Buffer.from(JSON.stringify(body));
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", SECRET).update(Buffer.concat([Buffer.from(`${t}.`), raw])).digest("hex");
    return fetch(`${origin}/v1/payments/webhook`, {
      method: "POST", headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` },
      body: raw,
    }).then(async (response) => ({ http: response.status, body: await response.json().catch(() => null) }));
  }

  // ── Who owns an order ─────────────────────────────────────────────────────

  describe("an order belongs to the member the identity authority names", () => {
    it("stores the member reference, never the session and never the caller's word", async () => {
      const customer = signIn();
      const { order: created } = await ordered(customer);
      const row = await order(created.id);
      assert.equal(row.member_ref, customer.memberRef);
      assert.match(row.member_ref, /^accqui:[0-9a-f-]{36}$/);
      const stored = JSON.stringify(row);
      assert.ok(!stored.includes(customer.token), "the session must never be written to the order");
    });

    it("holds the points for that same member, and for no other", async () => {
      const customer = signIn();
      const { order: created } = await ordered(customer);
      const row = await order(created.id);
      const hold = await base.inspect({ memberRef: row.member_ref, orderRef: created.id });
      assert.equal(hold.known, true, "the hold belongs to the order's own member");
      assert.equal(hold.status, "HELD");
      assert.equal(row.points_hold_ref, hold.holdId);
      assert.equal(hold.points, row.points_applied);

      // And under nobody else's name: a different member has no such hold.
      const other = signIn();
      assert.equal((await base.inspect({ memberRef: other.memberRef, orderRef: created.id })).known, false);
    });

    it("gives the same person the same reference every time, and creates no registry of its own", async () => {
      const customer = signIn();
      const first = await ordered(customer);
      const second = await ordered(customer);
      assert.equal((await order(first.order.id)).member_ref, customer.memberRef);
      assert.equal((await order(second.order.id)).member_ref, customer.memberRef);

      // Events keeps no member table, no second identity and no second balance:
      // the reference is all it stores.
      const tables = await owner.query(`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'ticketing' AND (table_name LIKE '%member%' OR table_name LIKE '%identit%')
      `);
      assert.deepEqual(tables.rows, [], "Events must not keep its own member registry");
    });
  });

  // ── Sessions that do not work ─────────────────────────────────────────────

  describe("sessions that do not work", () => {
    it("separates invalid, expired, unavailable and unmappable — and creates nothing", async () => {
      const event = await published();
      const attempt = (token) => call("POST", "/v1/orders", {
        token, key: `id-${randomUUID()}`,
        body: { eventId: event.id, quantity: 1, requestedPoints: 400, pricingVersion: event.pricingVersion } });

      const none = await attempt(undefined);
      assert.equal(none.http, 401);

      const invalid = await attempt("session-that-was-never-issued");
      assert.equal(invalid.http, 401);

      const expired = signIn({ expired: true });
      const stale = await attempt(expired.token);
      assert.equal(stale.http, 401);
      assert.match(String(stale.body?.message ?? ""), /sign in again/i);

      // An identity authority that cannot be asked is NOT a refusal. Telling the
      // customer to sign in again would be false, and at scale it signs out
      // everybody for somebody else's outage.
      control.unavailable = true;
      const outage = await attempt(signIn().token);
      assert.equal(outage.http, 503);
      assert.equal(outage.code, "identity_unavailable");
      control.unavailable = false;

      // A session that verifies but maps to no member: nothing is invented.
      const unmapped = signIn({ unmapped: true });
      const missing = await attempt(unmapped.token);
      assert.equal(missing.http, 503);
      assert.equal(missing.code, "identity_unavailable");

      // A verified sign-in whose Rewards membership does not exist yet: an
      // honest 409 the website can act on, not an outage, and nothing created.
      const newcomer = signIn({ setupRequired: true });
      const setup = await attempt(newcomer.token);
      assert.equal(setup.http, 409);
      assert.equal(setup.code, "account_setup_required");

      const suspended = signIn({ suspended: true });
      const refused = await attempt(suspended.token);
      assert.equal(refused.http, 403);

      const orders = await owner.query(
        "select count(*)::int as n from ticketing.orders where event_id = $1", [event.id]);
      assert.equal(orders.rows[0].n, 0, "not one refused session created an order");
      const inventory = await owner.query(
        "select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(inventory.rows[0].held, 0, "and nothing was held");
    });

    it("never falls back to a development identity when verification fails", async () => {
      // The selection happens once, at startup, and in production the
      // development authorizer cannot even be constructed. This asserts the
      // selection itself: with a Rewards seam present, `EVENTS_MEMBER_AUTH=rewards`
      // picks the real one, and production never picks the development one.
      assert.equal(resolveMemberAuthorizer(
        { NODE_ENV: "test", EVENTS_DEV_MEMBER_AUTH: "true", EVENTS_MEMBER_AUTH: "rewards" },
        { rewards }).kind, "rewards");
      assert.equal(resolveMemberAuthorizer({ NODE_ENV: "production" }, { rewards }).kind, "rewards");
      assert.equal(resolveMemberAuthorizer({ NODE_ENV: "production" }, {}).kind, "production");
      assert.throws(() => createRewardsMemberAuthorizer({}), /resolve a member session/);

      // And a failure inside the real authorizer produces an error, never an actor.
      control.unavailable = true;
      const authorizer = createRewardsMemberAuthorizer(rewards);
      await assert.rejects(() => authorizer.authorize({ authorization: `Bearer ${signIn().token}` }),
        (error) => error.code === "identity_unavailable" && error.httpStatus === 503);
      control.unavailable = false;
    });
  });

  // ── One member cannot reach another's things ──────────────────────────────

  describe("cross-account access", () => {
    it("hides another member's order, its tickets and every operation on it", async () => {
      const mine = signIn();
      const theirs = signIn();
      const { order: created } = await ordered(mine);

      const read = await call("GET", `/v1/orders/${created.id}`, { token: theirs.token });
      assert.equal(read.http, 404, "another member's order does not exist for them");

      const tickets = await call("GET", `/v1/orders/${created.id}/tickets`, { token: theirs.token });
      assert.equal(tickets.http, 404);

      for (const [path, body] of [
        [`/v1/orders/${created.id}/payment`, undefined],
        [`/v1/orders/${created.id}/payment-attempt`, { paymentAttemptRef: "pi_theirs" }],
        [`/v1/orders/${created.id}/release`, undefined],
      ]) {
        const refused = await call("POST", path, { token: theirs.token, body });
        assert.equal(refused.http, 404, `${path} must not be reachable by another member`);
      }

      const listed = await call("GET", "/v1/orders", { token: theirs.token });
      assert.ok(!(listed.body.items ?? []).some((item) => item.id === created.id),
        "and it does not appear in their list");

      // Untouched throughout.
      const row = await order(created.id);
      assert.equal(row.member_ref, mine.memberRef);
      assert.equal(row.status, "RESERVED");
    });

    it("lets the owner do all of it", async () => {
      const mine = signIn();
      const { order: created } = await ordered(mine);
      assert.equal((await call("GET", `/v1/orders/${created.id}`, { token: mine.token })).http, 200);
      const paying = await call("POST", `/v1/orders/${created.id}/payment`, { token: mine.token });
      assert.equal(paying.http, 200);
      assert.ok(paying.body.clientSecret);
    });

    it("still shows the owner their order and its event after the event leaves the catalogue", async () => {
      const mine = signIn();
      const theirs = signIn();
      const { event, order: created } = await ordered(mine);
      const cancelled = await call("POST", `/v1/staff/events/${event.id}/transitions`,
        { staff: true, body: { to: "CANCELLED" } });
      assert.equal(cancelled.http, 200, JSON.stringify(cancelled.body));
      assert.equal((await call("GET", `/v1/events/${event.id}`, {})).http, 404, "it has left the published catalogue");

      // The confirmation and payment pages draw the event from here instead.
      const read = await call("GET", `/v1/orders/${created.id}`, { token: mine.token });
      assert.equal(read.http, 200);
      assert.deepEqual(read.body.event, {
        id: event.id, title: "Identity Test Event", venueName: "Test Venue", venueCity: "Leicester",
        startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
        timezone: "Europe/London", status: "CANCELLED" });
      assert.equal((await call("GET", `/v1/orders/${created.id}`, { token: theirs.token })).http, 404,
        "and still to nobody else");
    });
  });

  // ── Life after the session ────────────────────────────────────────────────

  describe("after the customer session has gone", () => {
    it("settles the payment and issues the tickets with the service identity alone", async () => {
      const customer = signIn();
      const { order: created } = await ordered(customer);
      const intent = await call("POST", `/v1/orders/${created.id}/payment`, { token: customer.token });
      assert.equal(intent.http, 200);

      // The customer signs out and their session expires. Money has moved.
      sessions.set(customer.token, { ...sessions.get(customer.token), expired: true });
      provider.simulate(intent.body.paymentIntentId, "succeeded");
      const row = await order(created.id);
      const delivered = await webhook("payment_intent.succeeded", intent.body.paymentIntentId, {
        amount: row.payable_pence, amount_received: row.payable_pence, currency: "gbp" });
      assert.equal(delivered.http, 200);

      // The WORKER settles it. It holds a service identity and no session.
      for (let pass = 0; pass < 6; pass += 1) {
        const batch = await worker.drainOutbox({ orderId: created.id, now: new Date(Date.now() + 15 * 60_000) });
        if (batch.length === 0) break;
      }

      const settled = await order(created.id);
      assert.equal(settled.status, "PAID");
      assert.equal(settled.points_hold_status, "REDEEMED");
      assert.equal(settled.member_ref, customer.memberRef, "still the same member");
      const hold = await base.inspect({ memberRef: customer.memberRef, orderRef: created.id });
      assert.equal(hold.status, "REDEEMED");

      // The customer cannot read their own order any more, because their session
      // is gone — but nothing about the order depended on it.
      const read = await call("GET", `/v1/orders/${created.id}`, { token: customer.token });
      assert.equal(read.http, 401);
    });

    it("returns the points and the seat with the service identity alone", async () => {
      const customer = signIn();
      const { event, order: created } = await ordered(customer);
      sessions.set(customer.token, { ...sessions.get(customer.token), expired: true });

      const released = await call("POST", `/v1/staff/orders/${created.id}/release`, {
        staff: true, body: { memberRef: customer.memberRef, reason: "ORDER_EXPIRED_UNPAID" } });
      assert.ok(released.http === 200 || released.http === 202, JSON.stringify(released.body));
      for (let pass = 0; pass < 6; pass += 1) {
        const batch = await worker.drainOutbox({ orderId: created.id, now: new Date(Date.now() + 15 * 60_000) });
        if (batch.length === 0) break;
      }

      const row = await order(created.id);
      assert.equal(row.status, "RELEASED");
      assert.equal((await base.inspect({ memberRef: customer.memberRef, orderRef: created.id })).status, "RELEASED");
      const inventory = await owner.query(
        "select held, committed from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.deepEqual(inventory.rows[0], { held: 0, committed: 0 });
    });
  });
});
