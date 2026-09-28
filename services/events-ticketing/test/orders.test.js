// Orders and durable reservations — against a REAL PostgreSQL database.
//
// The claims worth proving here are claims about PostgreSQL and about time:
// that a conditional UPDATE really stops ten concurrent buyers from taking
// eleven tickets, that a trigger really refuses to edit accepted pricing, and
// — the one this increment exists for — that an expired reservation really does
// keep holding its inventory.
//
// SKIPS when TEST_DATABASE_URL is unset, and a skip is reported as a skip.
//
// WHAT THIS DOES NOT COVER, and must never be described as covering: real
// payments, ticket issuance, offline admission, and the Rewards ledger. The
// Rewards adapter used here is the DEVELOPMENT stand-in; it implements the
// semantics of a contract that is proposed and unimplemented
// (nojendraola/accqui-mobile PR #5). Passing tests here are not evidence that
// the Rewards points API exists.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { EventsRepository } from "../src/repository.js";
import { OrdersRepository, OrderError } from "../src/orders.js";
import { priceOrder, assessChargeability, reconcileOrder, PricingRefusedError, paymentMinimumPence } from "../src/order-pricing.js";
import {
  createDevelopmentRewardsAdapter, createProductionRewardsAdapter,
  resolveRewardsAdapter, RewardsUnavailableError, RewardsRefusedError,
} from "../src/rewards-adapter.js";
import {
  createDevelopmentMemberAuthorizer, createProductionMemberAuthorizer,
  resolveMemberAuthorizer, AuthenticationError, AuthorizationError,
  createDevelopmentAuthorizer,
} from "../src/authorization.js";
import { createApp } from "../src/api.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const STAFF = { kind: "STAFF", ref: "dev:tester", scope: "accqui", source: "development" };
const DEV_ENV = { NODE_ENV: "test", EVENTS_DEV_REWARDS_ADAPTER: "true" };

const key = () => `idem-${randomUUID()}`;

function draft(overrides = {}) {
  return {
    title: "Orders Test Event", description: "A test event.",
    venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
    startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
    timezone: "Europe/London", entryConditions: ["Over 18s only"],
    regularPence: 1200, minimumPence: 1000, allocation: 100,
    ...overrides,
  };
}

/* ── Pure: the seams and the pricing, no database needed ─────────────────── */

describe("the Rewards seam", () => {
  it("refuses in production and names the dependency rather than pretending", async () => {
    // Not "return zero points". A production adapter that answered would let a
    // real member spend points that no ledger recorded.
    const adapter = createProductionRewardsAdapter();
    await assert.rejects(adapter.reserve({}),
      (e) => e instanceof RewardsUnavailableError && /PR #5/.test(e.message) && /proposal/.test(e.message));
  });

  it("cannot construct the development adapter in production even with the flag set", () => {
    assert.throws(() => createDevelopmentRewardsAdapter({
      NODE_ENV: "production", EVENTS_DEV_REWARDS_ADAPTER: "true",
    }), /never be constructed in production/);
  });

  it("resolves to the production adapter in production whatever the flags say", () => {
    assert.equal(resolveRewardsAdapter({
      NODE_ENV: "production", EVENTS_DEV_REWARDS_ADAPTER: "true",
    }).kind, "production");
  });

  for (const value of ["TRUE", "1", "yes", " true", "", "false", undefined]) {
    it(`treats EVENTS_DEV_REWARDS_ADAPTER=${JSON.stringify(value)} as off`, () => {
      assert.equal(resolveRewardsAdapter({ NODE_ENV: "test", EVENTS_DEV_REWARDS_ADAPTER: value }).kind, "production");
    });
  }

  it("subtracts outstanding holds from what can be spent", async () => {
    // The encumbered balance. The Rewards ledger's own available_points does
    // NOT do this today — a pending debit leaves it unchanged — which is why
    // the contract requires a separate predicate and why the stand-in models
    // the corrected behaviour rather than the current one.
    const r = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "1000" });
    assert.equal((await r.balance("m1")).spendable, 1000);
    await r.reserve({ memberRef: "m1", orderRef: randomUUID(), points: 600, expiresAt: "2026-12-01T00:00:00Z" });
    assert.equal((await r.balance("m1")).spendable, 400);
    assert.equal((await r.balance("m1")).confirmed, 1000, "a hold is not yet a debit");
  });

  it("is idempotent on the order, not on a retry key", async () => {
    const r = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "1000" });
    const orderRef = randomUUID();
    const a = await r.reserve({ memberRef: "m", orderRef, points: 400, expiresAt: "2026-12-01T00:00:00Z" });
    const b = await r.reserve({ memberRef: "m", orderRef, points: 400, expiresAt: "2026-12-01T00:00:00Z" });
    assert.equal(a.holdId, b.holdId);
    assert.equal((await r.balance("m")).spendable, 600, "the second call held nothing extra");
  });

  it("refuses to release a hold while a payment attempt is open, at any age", async () => {
    const r = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "1000" });
    const orderRef = randomUUID();
    // An expiry far in the past. Age is irrelevant to the refusal, which is
    // the point.
    const h = await r.reserve({ memberRef: "m", orderRef, points: 200, expiresAt: "2000-01-01T00:00:00Z" });
    await r.attachPaymentAttempt({
      memberRef: "m", holdId: h.holdId, orderRef, paymentAttemptRef: "pi_1", sourceGeneration: 1 });
    await assert.rejects(r.release({
      memberRef: "m", holdId: h.holdId, orderRef, reason: "PAYMENT_FAILED", sourceGeneration: 2 }),
    (e) => e instanceof RewardsRefusedError && e.code === "payment_in_flight");
  });

  it("refuses a decision older than the one it has applied, and one that claims another order", async () => {
    // The stand-in enforces the same fence and the same hold/order binding as
    // the Rewards service (its migration 016). A stand-in that did not would let
    // this service pass tests the real service fails.
    const r = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "1000" });
    const orderRef = randomUUID();
    const h = await r.reserve({ memberRef: "m", orderRef, points: 200, expiresAt: "2026-12-01T00:00:00Z" });
    await r.attachPaymentAttempt({
      memberRef: "m", holdId: h.holdId, orderRef, paymentAttemptRef: "pi_A", sourceGeneration: 1 });
    await r.clearPaymentAttempt({
      memberRef: "m", holdId: h.holdId, orderRef, paymentAttemptRef: "pi_A", sourceGeneration: 2 });

    // The delayed attach that used to re-open a cancelled payment.
    await assert.rejects(r.attachPaymentAttempt({
      memberRef: "m", holdId: h.holdId, orderRef, paymentAttemptRef: "pi_A", sourceGeneration: 1 }),
    (e) => e.code === "stale_generation");
    assert.equal((await r.inspect({ memberRef: "m", orderRef })).paymentAttemptRef, null);

    // One generation cannot carry two different decisions.
    await r.attachPaymentAttempt({
      memberRef: "m", holdId: h.holdId, orderRef, paymentAttemptRef: "pi_B", sourceGeneration: 3 });
    await assert.rejects(r.attachPaymentAttempt({
      memberRef: "m", holdId: h.holdId, orderRef, paymentAttemptRef: "pi_C", sourceGeneration: 3 }),
    (e) => e.code === "generation_conflict");

    // And a hold belongs to one order for ever.
    await assert.rejects(r.release({
      memberRef: "m", holdId: h.holdId, orderRef: randomUUID(), reason: "PAYMENT_FAILED", sourceGeneration: 4 }),
    (e) => e.code === "hold_order_mismatch");
  });

  it("reports an unknown hold as unknown instead of inventing one", async () => {
    const r = createDevelopmentRewardsAdapter(DEV_ENV);
    assert.deepEqual(await r.inspect({ memberRef: "m", holdId: randomUUID() }),
      { known: false, source: "development-adapter" });
  });

  it("treats redeem and release as idempotent, and redeem-after-release as terminal", async () => {
    const r = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "1000" });
    const paidOrder = randomUUID();
    const h = await r.reserve({ memberRef: "m", orderRef: paidOrder, points: 200, expiresAt: "2026-01-01T00:00:00Z" });
    const redeem = { memberRef: "m", holdId: h.holdId, orderRef: paidOrder, settlementRef: "pi_1" };
    assert.equal((await r.redeem(redeem)).status, "REDEEMED");
    assert.equal((await r.redeem(redeem)).status, "REDEEMED", "a retry is not an error");
    // A DIFFERENT settlement for the same hold is not a retry.
    await assert.rejects(r.redeem({ ...redeem, settlementRef: "pi_2" }), (e) => e.code === "settlement_ref_conflict");
    await assert.rejects(r.release({
      memberRef: "m", holdId: h.holdId, orderRef: paidOrder, reason: "PAYMENT_FAILED", sourceGeneration: 1 }),
    (e) => e.code === "already_redeemed");

    const cancelledOrder = randomUUID();
    const g = await r.reserve({
      memberRef: "m", orderRef: cancelledOrder, points: 100, expiresAt: "2026-01-01T00:00:00Z" });
    const release = {
      memberRef: "m", holdId: g.holdId, orderRef: cancelledOrder, reason: "CUSTOMER_CANCELLED", sourceGeneration: 1 };
    await r.release(release);
    await r.release(release);
    await assert.rejects(r.release({ ...release, reason: "PAYMENT_FAILED", sourceGeneration: 2 }),
      (e) => e.code === "release_reason_conflict");
    await assert.rejects(r.redeem({
      memberRef: "m", holdId: g.holdId, orderRef: cancelledOrder, settlementRef: "pi_late" }),
    (e) => e.code === "hold_released");
  });

  it("reverses partially and never beyond the original redemption", async () => {
    const r = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "1000" });
    const reversedOrder = randomUUID();
    const h = await r.reserve({ memberRef: "m", orderRef: reversedOrder, points: 600, expiresAt: "2026-01-01T00:00:00Z" });
    const redeemed = await r.redeem({ memberRef: "m", holdId: h.holdId, orderRef: reversedOrder, settlementRef: "pi_r" });
    assert.equal((await r.balance("m")).confirmed, 400);
    const after = await r.reverse({ memberRef: "m", redemptionId: redeemed.redemptionId, points: 200 });
    assert.equal(after.reversiblePoints, 400);
    assert.equal((await r.balance("m")).confirmed, 600);
    await r.reverse({ memberRef: "m", redemptionId: redeemed.redemptionId, points: 400 });
    assert.equal((await r.balance("m")).confirmed, 1000);
    await assert.rejects(r.reverse({ memberRef: "m", redemptionId: redeemed.redemptionId, points: 1 }),
      (e) => e.code === "reversal_exceeds_redemption");
  });
});

describe("member authorization", () => {
  it("refuses on the production path and names the missing identity bridge wiring", async () => {
    await assert.rejects(createProductionMemberAuthorizer().authorize({}),
      (e) => e instanceof AuthorizationError && /not wired to the Accqui identity bridge/.test(e.message));
  });
  it("cannot be constructed in production", () => {
    assert.throws(() => createDevelopmentMemberAuthorizer({
      NODE_ENV: "production", EVENTS_DEV_MEMBER_AUTH: "true" }), /never be constructed in production/);
  });
  it("marks a development identity as unverified so no caller can mistake it", async () => {
    const a = await createDevelopmentMemberAuthorizer({ NODE_ENV: "test", EVENTS_DEV_MEMBER_AUTH: "true" })
      .authorize({ "x-accqui-member-ref": "dev:member-1" });
    assert.equal(a.source, "development-unverified");
  });
  it("refuses a malformed member reference rather than trusting the header", async () => {
    const a = createDevelopmentMemberAuthorizer({ NODE_ENV: "test", EVENTS_DEV_MEMBER_AUTH: "true" });
    for (const ref of ["", "short", "has space", "../../etc", undefined, 42]) {
      await assert.rejects(a.authorize({ "x-accqui-member-ref": ref }), (e) => e instanceof AuthenticationError);
    }
  });
  it("resolves to production in production whatever the flag says", () => {
    assert.equal(resolveMemberAuthorizer({ NODE_ENV: "production", EVENTS_DEV_MEMBER_AUTH: "true" }).kind, "production");
  });
});

describe("order pricing", () => {
  it("matches the worked example: £12 tickets, £10 floor, 3 tickets, 1,200 points", () => {
    const o = priceOrder({ quantity: 3, regularPence: 1200, minimumPence: 1000, requestedPoints: 1200, spendablePoints: 2470 });
    assert.equal(o.pointsApplied, 1200);
    assert.equal(o.discountPence, 600);
    assert.equal(o.payablePence, 3000);
    assert.deepEqual(o.lines.map((l) => l.payablePence), [1000, 1000, 1000]);
  });

  it("caps at the floor rather than spending points that buy nothing", () => {
    const o = priceOrder({ quantity: 3, regularPence: 1200, minimumPence: 1000, requestedPoints: 99999, spendablePoints: 99999 });
    assert.equal(o.pointsApplied, 1200, "only the points that bought a penny are applied");
    assert.equal(o.payablePence, 3000);
  });

  it("distributes an indivisible remainder by ticket ordinal, deterministically", () => {
    const o = priceOrder({ quantity: 3, regularPence: 1200, minimumPence: 0, requestedPoints: 2, spendablePoints: 1000 });
    assert.deepEqual(o.lines.map((l) => l.discountPence), [1, 0, 0]);
    assert.equal(o.pointsApplied, 2);
  });

  it("never exceeds what the member can actually spend", () => {
    const o = priceOrder({ quantity: 2, regularPence: 1200, minimumPence: 0, requestedPoints: 2000, spendablePoints: 401 });
    assert.equal(o.pointsApplied, 400, "401 points buy 200 pence; the odd point buys nothing");
  });

  it("reconciles every combination it produces", () => {
    let checked = 0;
    for (let q = 1; q <= 5; q += 1) {
      for (let r = 0; r <= 1500; r += 137) {
        for (let m = 0; m <= r; m += 211) {
          for (const points of [0, 1, 2, 41, 400, 1200, 99999]) {
            const o = priceOrder({ quantity: q, regularPence: r, minimumPence: m, requestedPoints: points, spendablePoints: 5000 });
            assert.deepEqual(reconcileOrder(o), [], `q=${q} r=${r} m=${m} p=${points}`);
            checked += 1;
          }
        }
      }
    }
    assert.ok(checked > 200, `swept ${checked} combinations`);
  });

  it("keeps the three refusals separate", () => {
    // A free order. The FLOOR is satisfied (it is zero), so the floor rule has
    // nothing to say — which is exactly why zero-cash needs its own answer.
    const free = priceOrder({ quantity: 1, regularPence: 500, minimumPence: 0, requestedPoints: 1000, spendablePoints: 1000 });
    assert.equal(free.payablePence, 0);
    assert.throws(() => assessChargeability(free), (e) => e.code === "zero_cash_unsupported");

    // A positive amount that is still too small to charge. A different problem
    // with a different owner: the floor is Accqui's rule, this is a provider's.
    const tiny = priceOrder({ quantity: 1, regularPence: 500, minimumPence: 10, requestedPoints: 980, spendablePoints: 1000 });
    assert.equal(tiny.payablePence, 10);
    assert.throws(() => assessChargeability(tiny, { paymentMinimumPence: 30 }),
      (e) => e.code === "below_payment_minimum");

    // And a floor breach, which priceOrder cannot produce but a hand-built
    // order can — so the check exists independently of the calculator.
    assert.throws(() => assessChargeability({ quantity: 1, minimumPence: 500, payablePence: 100 }),
      (e) => e.code === "below_event_floor");
  });

  it("refuses a non-integer or negative input rather than coercing it", () => {
    for (const bad of [null, undefined, "3", 3.5, -1, NaN]) {
      assert.throws(() => priceOrder({
        quantity: 1, regularPence: 1200, minimumPence: 0, requestedPoints: bad, spendablePoints: 100,
      }), (e) => e instanceof PricingRefusedError);
    }
  });

  it("refuses a malformed payment minimum rather than defaulting silently", () => {
    assert.throws(() => paymentMinimumPence({ EVENTS_PAYMENT_MINIMUM_PENCE: "thirty" }), /whole number/);
    assert.throws(() => paymentMinimumPence({ EVENTS_PAYMENT_MINIMUM_PENCE: "-1" }), /non-negative/);
    assert.equal(paymentMinimumPence({ EVENTS_PAYMENT_MINIMUM_PENCE: "0" }), 0);
    assert.equal(paymentMinimumPence({}), 30, "a documented development placeholder, not a provider fact");
  });
});

/* ── Against real PostgreSQL ─────────────────────────────────────────────── */

describe("orders against real PostgreSQL", { skip: !DATABASE_URL && "TEST_DATABASE_URL is not set" }, () => {
  let pool; let repo; let rewards; let orders;

  const member = () => `dev:member-${randomUUID()}`;

  before(async () => {
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 12 });
    repo = new EventsRepository(pool);
    rewards = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "2470" });
    orders = new OrdersRepository(pool, rewards, { NODE_ENV: "test" });
  });
  after(async () => { await pool.end(); });

  async function published(overrides = {}) {
    const event = await repo.createEvent(STAFF, draft(overrides), { requestId: "t" });
    await repo.transition(STAFF, event.id, "PUBLISHED", { requestId: "t" });
    return (await repo.getForStaff(event.id));
  }

  describe("the event price freeze that is no longer there", () => {
    it("lets staff change the minimum price after publication", async () => {
      // 001 refused this. It was not asked for, and it forbade ordinary
      // commercial acts that no committed order can be harmed by.
      const event = await published();
      const updated = await repo.updateEvent(STAFF, event.id, { minimumPence: 800 }, { requestId: "t" });
      assert.equal(updated.minimumPence, 800);
    });

    it("bumps pricingVersion for a price change and not for anything else", async () => {
      const event = await published();
      assert.equal(event.pricingVersion, 1);
      const renamed = await repo.updateEvent(STAFF, event.id, { venueCity: "Nottingham" }, { requestId: "t" });
      assert.equal(renamed.pricingVersion, 1, "a venue correction must not invalidate open quotes");
      assert.equal(renamed.version, event.version + 1, "but it is still an audited edit");
      const repriced = await repo.updateEvent(STAFF, event.id, { regularPence: 1500 }, { requestId: "t" });
      assert.equal(repriced.pricingVersion, 2);
    });

    it("still refuses a floor above the price, because that is arithmetic and not policy", async () => {
      const event = await published();
      await assert.rejects(repo.updateEvent(STAFF, event.id, { minimumPence: 5000 }, { requestId: "t" }));
    });
  });

  describe("reserving", () => {
    it("stores a complete guest delivery contact atomically and replays the same order", async () => {
      const event = await published();
      const guestRef = `guest:${randomUUID()}`;
      const idempotencyKey = key();
      const request = {
        memberRef: guestRef, eventId: event.id, quantity: 2, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey, requestId: "guest-test",
        anonymous: true,
        deliveryContact: {
          email: "guest@example.com", fullName: "Guest Buyer",
          mobile: "+447700900000", source: "guest-checkout",
        },
      };
      const first = await orders.reserve(request);
      const replay = await orders.reserve(request);
      assert.equal(replay.replayed, true);
      assert.equal(replay.order.id, first.order.id);
      assert.equal(first.order.pointsApplied, 0, "guest checkout never consumes points");

      const { rows } = await pool.query(
        "select email, source, full_name, mobile from ticketing.order_delivery_contacts where order_id = $1",
        [first.order.id],
      );
      assert.deepEqual(rows, [{
        email: "guest@example.com", source: "guest-checkout",
        full_name: "Guest Buyer", mobile: "+447700900000",
      }]);
    });

    it("rolls inventory back when an incomplete guest contact is refused by the database", async () => {
      const event = await published({ allocation: 3 });
      await assert.rejects(orders.reserve({
        memberRef: `guest:${randomUUID()}`, eventId: event.id, quantity: 2, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "guest-invalid",
        anonymous: true,
        deliveryContact: {
          email: "guest@example.com", fullName: "Guest Buyer",
          mobile: null, source: "guest-checkout",
        },
      }), (error) => error?.code === "23514");
      const { rows } = await pool.query(
        "select held, committed from ticketing.event_inventory where event_id = $1", [event.id],
      );
      assert.deepEqual(rows[0], { held: 0, committed: 0 });
    });

    it("limits one guest session to ten active tickets per event", async () => {
      const event = await published({ allocation: 25 });
      const guest = `guest:${randomUUID()}`;
      const base = {
        memberRef: guest, eventId: event.id, requestedPoints: 0,
        pricingVersion: event.pricingVersion, requestId: "guest-cap", anonymous: true,
        deliveryContact: {
          email: "cap@example.com", fullName: "Guest Buyer",
          mobile: "+447700900001", source: "guest-checkout",
        },
      };
      await orders.reserve({ ...base, quantity: 6, idempotencyKey: key() });
      await orders.reserve({ ...base, quantity: 4, idempotencyKey: key() });
      await assert.rejects(
        orders.reserve({ ...base, quantity: 1, idempotencyKey: key() }),
        (error) => error instanceof OrderError && error.code === "guest_ticket_limit",
      );
      const { rows } = await pool.query(
        "select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 10);
    });

    it("reclaims only expired guest orders that never reached payment", async () => {
      const event = await published({ allocation: 4 });
      const firstGuest = `guest:${randomUUID()}`;
      const first = await orders.reserve({
        memberRef: firstGuest, eventId: event.id, quantity: 4, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "guest-expire",
        anonymous: true,
        deliveryContact: {
          email: "expired@example.com", fullName: "Expired Guest",
          mobile: "+447700900002", source: "guest-checkout",
        },
      });
      await pool.query(
        "update ticketing.orders set reservation_expires_at = now() - interval '1 minute' where id = $1",
        [first.order.id]);

      const replacement = await orders.reserve({
        memberRef: `guest:${randomUUID()}`, eventId: event.id, quantity: 4, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "guest-replace",
        anonymous: true,
        deliveryContact: {
          email: "replacement@example.com", fullName: "Replacement Guest",
          mobile: "+447700900003", source: "guest-checkout",
        },
      });
      assert.equal(replacement.order.quantity, 4);
      const released = await orders.get(first.order.id, firstGuest);
      assert.equal(released.status, "RELEASED");
      assert.equal(released.releasedReason, "ORDER_EXPIRED_UNPAID");
      const { rows } = await pool.query(
        "select held, committed from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.deepEqual(rows[0], { held: 4, committed: 0 });
    });

    it("freezes the accepted per-ticket amounts on the order", async () => {
      const event = await published();
      const m = member();
      const { order } = await orders.reserve({
        memberRef: m, eventId: event.id, quantity: 3, requestedPoints: 1200,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t",
      });
      assert.equal(order.payablePence, 3000);
      assert.equal(order.pointsApplied, 1200);
      assert.deepEqual(order.lines.map((l) => l.payablePence), [1000, 1000, 1000]);

      // THE FREEZE. The event moves; the order does not.
      await repo.updateEvent(STAFF, event.id, { regularPence: 2000, minimumPence: 1800 }, { requestId: "t" });
      const after = await orders.get(order.id, m);
      assert.equal(after.regularPence, 1200, "the order keeps what the customer accepted");
      assert.equal(after.minimumPence, 1000);
      assert.equal(after.payablePence, 3000);
      assert.deepEqual(after.lines.map((l) => l.payablePence), [1000, 1000, 1000]);
    });

    it("refuses a quote priced against a version that has since changed", async () => {
      const event = await published();
      await repo.updateEvent(STAFF, event.id, { regularPence: 1500 }, { requestId: "t" });
      await assert.rejects(orders.reserve({
        memberRef: member(), eventId: event.id, quantity: 1, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t",
      }), (e) => e instanceof OrderError && e.code === "pricing_changed");
      // And nothing was held: a refused quote must not consume inventory.
      const { rows } = await pool.query("select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 0);
    });

    it("refuses to edit accepted pricing even by direct UPDATE", async () => {
      const event = await published();
      const m = member();
      const { order } = await orders.reserve({
        memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t",
      });
      await assert.rejects(
        pool.query("update ticketing.orders set payable_pence = 1 where id = $1", [order.id]),
        /accepted order pricing is frozen/);
      await assert.rejects(
        pool.query("update ticketing.order_lines set payable_pence = 1 where order_id = $1", [order.id]),
        /order_lines is immutable/);
      await assert.rejects(
        pool.query("delete from ticketing.order_lines where order_id = $1", [order.id]),
        /order_lines is immutable/);
    });

    it("has no per-account limit: one account may buy the whole remaining allocation", async () => {
      // Product decision, 16 September 2026: no per-person cap. The only bound
      // is Accqui's remaining allocation.
      const event = await published({ allocation: 60 });
      const m = member();
      const big = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 55, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      assert.equal(big.order.quantity, 55, "more than the old per-order cap of 50");
      assert.equal(big.order.lines.length, 55);
      const rest = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 5, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      assert.equal(rest.order.quantity, 5, "the same account again, up to the allocation");
      await assert.rejects(orders.reserve({ memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" }),
      (e) => e.code === "sold_out");
      const { rows } = await pool.query("select allocation, held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.deepEqual(rows[0], { allocation: 60, held: 60 });
    });

    it("refuses one more ticket than remains, and leaks nothing when it does", async () => {
      const event = await published({ allocation: 10 });
      const m = member();
      await orders.reserve({ memberRef: m, eventId: event.id, quantity: 7, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await assert.rejects(orders.reserve({ memberRef: member(), eventId: event.id, quantity: 4, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" }),
      (e) => e.code === "sold_out");
      const { rows } = await pool.query("select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 7, "the refused attempt held nothing");
    });

    it("has no per-account limit column, constraint or view field left to enforce", async () => {
      const { rows } = await pool.query(`
        select count(*)::int as n from information_schema.columns
         where table_schema = 'ticketing' and column_name = 'max_per_account'`);
      assert.equal(rows[0].n, 0);
      const constraints = await pool.query(`
        select pg_get_constraintdef(oid) as def from pg_constraint
         where connamespace = 'ticketing'::regnamespace and pg_get_constraintdef(oid) ~ '<= 50\\)'`);
      assert.deepEqual(constraints.rows, [], "no cap of 50 remains on quantity, ordinals or issuance counts");
      await assert.rejects(repo.createEvent(STAFF, { ...draft(), maxPerAccount: 6 }),
        (e) => e.fields.some((f) => f.field === "maxPerAccount" && /removed/.test(f.message)));
    });

    it("returns the SAME order for a replayed idempotency key", async () => {
      const event = await published();
      const m = member();
      const k = key();
      const a = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 2, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: k, requestId: "t" });
      const b = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 2, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: k, requestId: "t" });
      assert.equal(a.order.id, b.order.id);
      assert.equal(a.replayed, false);
      assert.equal(b.replayed, true);
      const { rows } = await pool.query("select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 2, "a replay held nothing extra");
    });

    it("refuses the same key for a different request rather than answering the wrong question", async () => {
      const event = await published();
      const m = member();
      const k = key();
      await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: k, requestId: "t" });
      await assert.rejects(orders.reserve({ memberRef: m, eventId: event.id, quantity: 2, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: k, requestId: "t" }),
      (e) => e.code === "idempotency_key_reused");
    });

    it("refuses a missing or too-short idempotency key", async () => {
      const event = await published();
      for (const k of [undefined, "", "short", 42, "x".repeat(129)]) {
        await assert.rejects(orders.reserve({ memberRef: member(), eventId: event.id, quantity: 1,
          requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: k, requestId: "t" }),
        (e) => e.code === "invalid_request");
      }
    });

    it("refuses an order for a draft event, through the published view", async () => {
      const event = await repo.createEvent(STAFF, draft(), { requestId: "t" });
      await assert.rejects(orders.reserve({ memberRef: member(), eventId: event.id, quantity: 1,
        requestedPoints: 0, idempotencyKey: key(), requestId: "t" }),
      (e) => e.code === "event_not_on_sale");
    });

    it("refuses an order once sales have closed", async () => {
      const event = await published({ salesCloseAt: "2026-01-01T00:00:00.000Z" });
      await assert.rejects(orders.reserve({ memberRef: member(), eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" }),
      (e) => e.code === "sales_closed");
    });

    it("refuses an order after the event has ended even when staff left it published", async () => {
      const event = await published({
        startsAt: "2026-01-01T19:00:00.000Z",
        endsAt: "2026-01-01T23:00:00.000Z",
        salesCloseAt: null,
      });
      await assert.rejects(orders.reserve({ memberRef: member(), eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" }),
      (e) => e.code === "sales_closed" && /finished/.test(e.message));
    });

    it("refuses a zero-cash order explicitly, rather than letting the floor answer for it", async () => {
      const event = await published({ regularPence: 500, minimumPence: 0, allocation: 10 });
      await assert.rejects(orders.reserve({ memberRef: member(), eventId: event.id, quantity: 1,
        requestedPoints: 1000, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" }),
      (e) => e.code === "zero_cash_unsupported" && /not settled/.test(e.message));
      const { rows } = await pool.query("select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 0, "a refused order holds nothing");
    });
  });

  describe("the agreed reservation sequence", () => {
    // Inventory is durably reserved and COMMITTED first; points are held
    // afterwards, outside any transaction.
    //
    // An earlier version did the opposite. The stated reason — never make a
    // network call while holding the inventory row lock — was sound, but the
    // ordering chosen to achieve it traded a liveness problem for a DURABILITY
    // one: the points hold was taken against an order id that had not been
    // written anywhere, so a crash before the commit left a hold in the Rewards
    // ledger keyed to an order no database of ours had ever heard of.

    /** A Rewards stand-in that records call order and can look at the database
     *  at the moment it is called. */
    function instrumented(behaviour = {}) {
      const base = createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "2470" });
      const calls = [];
      const observed = [];
      return {
        calls, observed,
        adapter: {
          ...base,
          kind: "instrumented",
          async balance(ref) { calls.push("balance"); return base.balance(ref); },
          async inspect(args) { calls.push("inspect"); return base.inspect(args); },
          async reserve(args) {
            calls.push("reserve");
            // What does the database look like RIGHT NOW, mid-call?
            const inventory = await pool.query(
              "select held from ticketing.event_inventory where event_id = (select event_id from ticketing.orders where id = $1)",
              [args.orderRef]);
            const order = await pool.query(
              "select status, points_hold_status from ticketing.orders where id = $1", [args.orderRef]);
            observed.push({
              inventoryHeld: inventory.rows[0]?.held ?? null,
              orderStatus: order.rows[0]?.status ?? null,
              pointsHoldStatus: order.rows[0]?.points_hold_status ?? null,
            });
            if (behaviour.reserveThrows) throw behaviour.reserveThrows;
            return base.reserve(args);
          },
          async release(args) { calls.push("release"); return base.release(args); },
        },
      };
    }

    it("has already COMMITTED the inventory reservation before it calls Rewards", async () => {
      // The assertion that matters. The order and its held seat are visible to
      // a separate connection at the instant the Rewards call is made, which is
      // only possible if that transaction committed first.
      const event = await published({ allocation: 5 });
      const { calls, observed, adapter } = instrumented();
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      await scoped.reserve({ memberRef: member(), eventId: event.id, quantity: 2, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });

      assert.equal(calls[0], "balance", "the balance READ comes first; it orphans nothing");
      assert.ok(calls.includes("reserve"));
      const atHoldTime = observed[0];
      assert.equal(atHoldTime.inventoryHeld, 2, "the seat was already durably held");
      assert.equal(atHoldTime.orderStatus, "RESERVED", "and the order row already existed");
      assert.equal(atHoldTime.pointsHoldStatus, "PENDING",
        "recorded as awaiting its hold, so a crash here is recoverable from our own database");
    });

    it("leaves a durable, UNPAYABLE order if the points hold cannot be confirmed", async () => {
      const event = await published({ allocation: 5 });
      const { adapter } = instrumented({
        reserveThrows: new RewardsUnavailableError("Rewards is unreachable"),
      });
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      const m = member();
      await assert.rejects(() => scoped.reserve({
        memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" }),
      (e) => e.code === "points_hold_pending");

      const { rows } = await pool.query(
        "select id, status, points_hold_status from ticketing.orders where member_ref = $1", [m]);
      assert.equal(rows[0].status, "RESERVED", "the order is durable");
      assert.equal(rows[0].points_hold_status, "PENDING");
      const { rows: queued } = await pool.query(
        "select kind, status from ticketing.outbox where order_id = $1", [rows[0].id]);
      assert.deepEqual(queued, [{ kind: "COMPLETE_POINTS_HOLD", status: "PENDING" }],
        "and the work to finish it is already queued");

      // And it cannot be paid in that state — the database refuses.
      await assert.rejects(() => pool.query(
        "update ticketing.orders set status = 'PENDING_PAYMENT' where id = $1", [rows[0].id]),
      /orders_payable_needs_points_held/);
    });

    it("releases the seat when the points can NEVER be held, because no payment can exist", async () => {
      // The one case where automatic release is safe, and the database is what
      // makes it safe: an order that never became payable cannot have a payment
      // attempt against it, so returning the seat strands nothing.
      const event = await published({ allocation: 5 });
      const { adapter } = instrumented({
        reserveThrows: new RewardsRefusedError("not enough points", "insufficient_points"),
      });
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      const m = member();
      await assert.rejects(() => scoped.reserve({
        memberRef: m, eventId: event.id, quantity: 2, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" }),
      (e) => e.code === "points_hold_failed");

      const { rows } = await pool.query(
        "select status, released_reason, points_hold_status, points_applied from ticketing.orders where member_ref = $1", [m]);
      assert.equal(rows[0].status, "RELEASED");
      assert.equal(rows[0].released_reason, "POINTS_HOLD_FAILED");
      assert.equal(rows[0].points_hold_status, "FAILED");
      assert.ok(rows[0].points_applied > 0,
        "the frozen pricing survives: it records what the customer accepted");
      const inventory = await pool.query(
        "select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(inventory.rows[0].held, 0, "the seat went back");
    });

    it("never calls Rewards at all when the tickets are already gone", async () => {
      // Inventory first means a sold-out order never touches the points system,
      // so there is nothing to compensate.
      const event = await published({ allocation: 1 });
      const { calls, adapter } = instrumented();
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      await scoped.reserve({ memberRef: member(), eventId: event.id, quantity: 1, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      const before = calls.filter((c) => c === "reserve").length;
      await assert.rejects(() => scoped.reserve({
        memberRef: member(), eventId: event.id, quantity: 1, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" }),
      (e) => e.code === "sold_out");
      assert.equal(calls.filter((c) => c === "reserve").length, before,
        "a sold-out order takes no points, so there is nothing to give back");
    });

    it("recovers a hold that was taken but never recorded", async () => {
      // The crash case: Rewards took the hold and the process died before the
      // order row was updated. Completing asks Rewards what it already holds
      // for this order rather than taking a second hold.
      const event = await published({ allocation: 5 });
      const { calls, adapter } = instrumented();
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      const m = member();
      const { order } = await scoped.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 400, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });

      // Rewind the order to the moment before the hold was recorded, leaving the
      // hold itself in place in Rewards.
      await pool.query(
        "update ticketing.orders set points_hold_ref = null, points_hold_status = 'PENDING' where id = $1",
        [order.id]);
      const reserveCalls = calls.filter((c) => c === "reserve").length;

      const repaired = await scoped.completePointsHold({ orderId: order.id, memberRef: m, requestId: "t" });
      assert.equal(repaired.pointsHoldStatus, "HELD");
      assert.equal(repaired.pointsHoldRef, order.pointsHoldRef, "the SAME hold was adopted");
      assert.equal(calls.filter((c) => c === "reserve").length, reserveCalls,
        "no second hold was taken");
    });

    it("answers a replay without calling Rewards at all", async () => {
      const event = await published({ allocation: 5 });
      const { calls, adapter } = instrumented();
      const scoped = new OrdersRepository(pool, adapter, { NODE_ENV: "test" });
      const m = member(); const k = key();
      await scoped.reserve({ memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: k, requestId: "t" });
      const before = calls.length;
      const replay = await scoped.reserve({ memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 400,
        pricingVersion: event.pricingVersion, idempotencyKey: k, requestId: "t" });
      assert.equal(replay.replayed, true);
      assert.equal(calls.length, before, "a retry consumes neither inventory nor points");
    });
  });

  describe("concurrency", () => {
    it("never sells more than the allocation, however many buyers race", async () => {
      // Ten buyers, two tickets. The conditional UPDATE is the whole defence:
      // there is no window between checking and holding, because they are one
      // statement.
      const event = await published({ allocation: 2 });
      const attempts = Array.from({ length: 10 }, () => orders.reserve({
        memberRef: member(), eventId: event.id, quantity: 1, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t",
      }));
      const results = await Promise.allSettled(attempts);
      const won = results.filter((r) => r.status === "fulfilled");
      const soldOut = results.filter((r) => r.status === "rejected" && r.reason.code === "sold_out");
      assert.equal(won.length, 2, "exactly the allocation");
      assert.equal(soldOut.length, 8);
      const { rows } = await pool.query(
        "select allocation, held, committed from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 2);
      assert.ok(rows[0].held + rows[0].committed <= rows[0].allocation);
    });

    it("never oversells when one account races itself for more than remains", async () => {
      // No per-account limit exists, so the allocation is the only thing that
      // can refuse these. Six concurrent 3-ticket orders against 10 tickets.
      const event = await published({ allocation: 10 });
      const m = member();
      const results = await Promise.allSettled(Array.from({ length: 6 }, () => orders.reserve({
        memberRef: m, eventId: event.id, quantity: 3, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t",
      })));
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 3);
      assert.ok(results.filter((r) => r.status === "rejected").every((r) => r.reason.code === "sold_out"));
      const { rows } = await pool.query("select allocation, held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.deepEqual(rows[0], { allocation: 10, held: 9 }, "never above the allocation, nothing leaked");
    });

    it("cannot be pushed past the allocation by a direct UPDATE either", async () => {
      const event = await published({ allocation: 1 });
      await assert.rejects(
        pool.query("update ticketing.event_inventory set held = 5 where event_id = $1", [event.id]),
        /inventory_within_allocation|below outstanding/);
    });
  });

  describe("the finality boundary: expiry never releases inventory", () => {
    async function expire(orderId) {
      // Reach past the repository to age the row. Nothing in the service can do
      // this, and that is the point: there is no code path that turns age into
      // a release, so a test has to create the condition by hand.
      //
      // It is also why the "window must be positive" rule is an INSERT trigger
      // rather than a CHECK — a CHECK would re-fire here and make the one
      // behaviour this suite exists to prove untestable.
      await pool.query(
        "update ticketing.orders set reservation_expires_at = now() - interval '1 hour' where id = $1", [orderId]);
    }

    it("keeps inventory held after the reservation window closes", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 2,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await expire(order.id);

      const after = await orders.get(order.id, m);
      assert.equal(after.overdue, true, "it is reported as overdue");
      assert.equal(after.status, "RESERVED", "and it is still a live reservation");
      const { rows } = await pool.query("select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 2, "the tickets are STILL HELD — a timer releases nothing");
    });

    it("still settles an expired reservation, because a payment may complete late", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 400, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await expire(order.id);
      const paid = await orders.markPaid(order.id, m, "settle_late", { requestId: "t" });
      assert.equal(paid.status, "PAID");
      const { rows } = await pool.query(
        "select held, committed from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].committed, 1);
      assert.equal(rows[0].held, 0);
    });

    it("refuses to release while a payment attempt is open, at any age", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await orders.attachPaymentAttempt(order.id, m, "pi_open", { requestId: "t" });
      await expire(order.id);
      for (const reason of ["PAYMENT_FAILED", "CUSTOMER_CANCELLED", "ORDER_EXPIRED_UNPAID"]) {
        await assert.rejects(orders.release(order.id, m, reason, { requestId: "t" }),
          (e) => e.code === "payment_in_flight" || e.code === "release_reason_not_applicable");
      }
      const { rows } = await pool.query("select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 1);
    });

    it("refuses a release with no reason, and has no reason meaning 'it got old'", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      for (const reason of [undefined, "", "EXPIRED", "TIMED_OUT", "TIMEOUT"]) {
        await assert.rejects(orders.release(order.id, m, reason, { requestId: "t" }),
          (e) => e.code === "release_reason_required");
      }
    });

    it("refuses ORDER_EXPIRED_UNPAID for an order that did reach payment", async () => {
      // The reason asserts more than age: it asserts nothing was ever
      // attempted. That cannot be used to paper over an unknown outcome.
      const event = await published({ allocation: 5 });
      const m = member();
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await orders.attachPaymentAttempt(order.id, m, "pi_1", { requestId: "t" });
      await orders.clearPaymentAttempt(order.id, m, { requestId: "t" });
      await pool.query("update ticketing.orders set status = 'PENDING_PAYMENT' where id = $1", [order.id]);
      await assert.rejects(orders.release(order.id, m, "ORDER_EXPIRED_UNPAID", { requestId: "t" }),
        (e) => e.code === "release_reason_not_applicable");
    });

    it("cannot record a release while an attempt is open, even by direct UPDATE", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await orders.attachPaymentAttempt(order.id, m, "pi_open", { requestId: "t" });
      await assert.rejects(pool.query(
        "update ticketing.orders set status = 'RELEASED', released_reason = 'PAYMENT_FAILED', released_at = now() where id = $1",
        [order.id]), /orders_release_needs_no_attempt/);
    });

    it("lists overdue orders as an advisory queue that releases nothing", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      // Oldest-first queue, capped per page: expire this order further back
      // than any other test's, so it is on the first page however many overdue
      // orders earlier runs left in a shared test database.
      await pool.query(
        "update ticketing.orders set reservation_expires_at = timestamptz '2020-06-01' where id = $1", [order.id]);
      const queue = await orders.listOverdue({});
      const mine = queue.find((o) => o.id === order.id);
      assert.ok(mine, "the order appears in the queue");
      assert.equal(mine.inventoryStillHeld, true);
      assert.ok(mine.overdueBySeconds > 0);
      // Reading the queue changed nothing.
      assert.equal((await orders.get(order.id, m)).status, "RESERVED");
      const { rows } = await pool.query("select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 1);
      // Leave nothing overdue behind for the next run.
      await orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" });
    });
  });

  describe("release, settlement and recovery", () => {
    it("returns inventory and points on an evidenced release", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const before = (await rewards.balance(m)).spendable;
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 2,
        requestedPoints: 400, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      assert.equal((await rewards.balance(m)).spendable, before - 400);
      const released = await orders.release(order.id, m, "PAYMENT_FAILED", { requestId: "t" });
      assert.equal(released.status, "RELEASED");
      assert.equal(released.releasedReason, "PAYMENT_FAILED");
      assert.equal((await rewards.balance(m)).spendable, before, "the points came back");
      const { rows } = await pool.query("select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 0);
    });

    it("is idempotent on release and on settlement", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const a = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await orders.release(a.order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" });
      const again = await orders.release(a.order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" });
      assert.equal(again.status, "RELEASED");

      const b = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1, requestedPoints: 0,
        pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await orders.markPaid(b.order.id, m, "s1", { requestId: "t" });
      const paidAgain = await orders.markPaid(b.order.id, m, "s1", { requestId: "t" });
      assert.equal(paidAgain.status, "PAID", "a replayed settlement is not an error");
      const { rows } = await pool.query("select committed from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].committed, 1, "and it did not commit twice");
    });

    it("refuses to release a paid order and points at the refund path instead", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await orders.markPaid(order.id, m, "s", { requestId: "t" });
      await assert.rejects(orders.release(order.id, m, "PAYMENT_FAILED", { requestId: "t" }),
        (e) => e.code === "already_paid" && /Refund/.test(e.message));
    });

    it("turns a points hold into a real debit only on settlement", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const before = (await rewards.balance(m)).confirmed;
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 400, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      assert.equal((await rewards.balance(m)).confirmed, before, "a hold is not a debit");
      await orders.markPaid(order.id, m, "s", { requestId: "t" });
      assert.equal((await rewards.balance(m)).confirmed, before - 400);
    });

    it("keeps one member's orders invisible to another", async () => {
      const event = await published({ allocation: 5 });
      const mine = member(); const theirs = member();
      const { order } = await orders.reserve({ memberRef: mine, eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await assert.rejects(orders.get(order.id, theirs), (e) => e.code === "order_not_found");
      await assert.rejects(orders.release(order.id, theirs, "CUSTOMER_CANCELLED", { requestId: "t" }),
        (e) => e.code === "order_not_found");
    });

    it("refuses an invalid status transition at the database, not only in code", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" });
      await assert.rejects(
        pool.query("update ticketing.orders set status = 'PAID', paid_at = now() where id = $1", [order.id]),
        /invalid order status transition/);
    });

    it("writes an audit row for every privileged order event", async () => {
      const event = await published({ allocation: 5 });
      const m = member();
      const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity: 1,
        requestedPoints: 0, pricingVersion: event.pricingVersion, idempotencyKey: key(), requestId: "t" });
      await orders.release(order.id, m, "CUSTOMER_CANCELLED", { requestId: "t" });
      const { rows } = await pool.query(
        "select action, outcome from ticketing.audit_events where resource_ref = $1 order by id", [order.id]);
      assert.deepEqual(rows.map((r) => r.action), ["order.reserved", "order.released"]);
      // And the audit carries no member reference, no money beyond the order's
      // own totals, and nothing that identifies a person.
      const { rows: payloads } = await pool.query(
        "select safe_payload from ticketing.audit_events where resource_ref = $1", [order.id]);
      for (const p of payloads) {
        assert.ok(!JSON.stringify(p.safe_payload).includes(m), "no member reference in an audit payload");
      }
    });
  });

  describe("least privilege", () => {
    // Privileges, not promises. The freeze on accepted pricing is a trigger AND
    // an absent grant; if a future migration hands the application role UPDATE
    // on order_lines, this fails even though the trigger still holds.
    async function privilege(role, table, verb) {
      const { rows } = await pool.query("select has_table_privilege($1, $2, $3) as ok", [role, table, verb]);
      return rows[0].ok;
    }

    it("gives the application role exactly what it needs on orders and no more", async () => {
      assert.equal(await privilege("ticketing_api", "ticketing.orders", "SELECT"), true);
      assert.equal(await privilege("ticketing_api", "ticketing.orders", "INSERT"), true);
      assert.equal(await privilege("ticketing_api", "ticketing.orders", "UPDATE"), true);
      assert.equal(await privilege("ticketing_api", "ticketing.orders", "DELETE"), false);
    });

    it("never grants UPDATE or DELETE on order_lines to anyone", async () => {
      for (const role of ["ticketing_api", "ticketing_worker", "ticketing_readonly"]) {
        assert.equal(await privilege(role, "ticketing.order_lines", "UPDATE"), false, role);
        assert.equal(await privilege(role, "ticketing.order_lines", "DELETE"), false, role);
      }
    });

    it("never grants DELETE on any orders table, so history is not removable", async () => {
      for (const table of ["ticketing.orders", "ticketing.order_lines",
        "ticketing.order_reservation_requests"]) {
        for (const role of ["ticketing_api", "ticketing_worker", "ticketing_readonly"]) {
          assert.equal(await privilege(role, table, "DELETE"), false, `${role} on ${table}`);
        }
      }
    });

    it("keeps the read-only role read-only", async () => {
      for (const table of ["ticketing.orders", "ticketing.order_lines"]) {
        assert.equal(await privilege("ticketing_readonly", table, "INSERT"), false, table);
        assert.equal(await privilege("ticketing_readonly", table, "UPDATE"), false, table);
      }
    });
  });

  describe("the HTTP surface", () => {
    const token = "t".repeat(40);
    const staffAuthorizer = createDevelopmentAuthorizer({
      NODE_ENV: "test", EVENTS_DEV_STAFF_AUTH: "true", EVENTS_DEV_STAFF_TOKEN: token,
    });
    const memberAuthorizer = createDevelopmentMemberAuthorizer({
      NODE_ENV: "test", EVENTS_DEV_MEMBER_AUTH: "true" });

    async function call(app, method, path, { body, auth, memberRef, idempotencyKey } = {}) {
      const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
      const req = Object.assign(
        (async function* () { yield* chunks; })(),
        { method, url: path, headers: {
          ...(auth ? { authorization: `Bearer ${auth}` } : {}),
          ...(memberRef ? { "x-accqui-member-ref": memberRef } : {}),
          ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
        } },
      );
      let status; let payload = "";
      const res = { writeHead(s) { status = s; return res; }, end(b) { payload = b ?? ""; }, destroy() {} };
      await app(req, res);
      return { status, body: payload ? JSON.parse(payload) : null };
    }

    function app() {
      return createApp({ pool, authorizer: staffAuthorizer, memberAuthorizer,
        rewards: createDevelopmentRewardsAdapter({ ...DEV_ENV, EVENTS_DEV_REWARDS_SEED_POINTS: "2470" }),
        env: { NODE_ENV: "test" } });
    }

    it("refuses an unidentified caller and never reaches the database", async () => {
      const event = await published();
      const r = await call(app(), "POST", "/v1/orders",
        { body: { eventId: event.id, quantity: 1 }, idempotencyKey: key() });
      assert.equal(r.status, 401);
      const { rows } = await pool.query("select held from ticketing.event_inventory where event_id = $1", [event.id]);
      assert.equal(rows[0].held, 0);
    });

    it("answers 201 for a new reservation and 200 for a replay of it", async () => {
      const event = await published();
      const a = app(); const m = member(); const k = key();
      const first = await call(a, "POST", "/v1/orders", {
        body: { eventId: event.id, quantity: 2, requestedPoints: 400, pricingVersion: event.pricingVersion },
        memberRef: m, idempotencyKey: k });
      assert.equal(first.status, 201);
      const replay = await call(a, "POST", "/v1/orders", {
        body: { eventId: event.id, quantity: 2, requestedPoints: 400, pricingVersion: event.pricingVersion },
        memberRef: m, idempotencyKey: k });
      assert.equal(replay.status, 200);
      assert.equal(replay.body.id, first.body.id);
    });

    it("returns a refusal a customer can act on, with no SQL or stack in it", async () => {
      const event = await published({ allocation: 1 });
      const a = app();
      await call(a, "POST", "/v1/orders", { body: { eventId: event.id, quantity: 1,
        pricingVersion: event.pricingVersion }, memberRef: member(), idempotencyKey: key() });
      const soldOut = await call(a, "POST", "/v1/orders", { body: { eventId: event.id, quantity: 1,
        pricingVersion: event.pricingVersion }, memberRef: member(), idempotencyKey: key() });
      assert.equal(soldOut.status, 409);
      assert.equal(soldOut.body.code, "sold_out");
      const text = JSON.stringify(soldOut.body);
      for (const leak of ["select ", "update ", "ticketing.", "at Object", "pg"]) {
        assert.ok(!text.toLowerCase().includes(leak.toLowerCase().trim()) || leak === "pg",
          `refusal leaked ${leak}`);
      }
    });

    it("lets a customer cancel their own order but not assert a payment outcome", async () => {
      const event = await published({ allocation: 5 });
      const a = app(); const m = member();
      const created = await call(a, "POST", "/v1/orders", { body: { eventId: event.id, quantity: 1,
        pricingVersion: event.pricingVersion }, memberRef: m, idempotencyKey: key() });
      const released = await call(a, "POST", `/v1/orders/${created.body.id}/release`, { memberRef: m });
      assert.equal(released.status, 200);
      // The route takes no reason from the body at all: a customer cannot claim
      // the provider failed, because they are not in a position to know.
      assert.equal(released.body.releasedReason, "CUSTOMER_CANCELLED");
    });

    it("keeps the staff overdue queue behind staff authorization and releases nothing", async () => {
      const a = app();
      const unauth = await call(a, "GET", "/v1/staff/orders/overdue");
      assert.equal(unauth.status, 401);
      const authed = await call(a, "GET", "/v1/staff/orders/overdue", { auth: token });
      assert.equal(authed.status, 200);
      assert.match(authed.body.note, /may still be paid/);
    });

    it("refuses ordering entirely when the service has no member authorizer or Rewards adapter", async () => {
      const bare = createApp({ pool, authorizer: staffAuthorizer });
      const r = await call(bare, "POST", "/v1/orders", { body: {}, memberRef: "dev:someone", idempotencyKey: key() });
      assert.equal(r.status, 503);
      assert.equal(r.body.code, "orders_unavailable");
    });
  });
});
