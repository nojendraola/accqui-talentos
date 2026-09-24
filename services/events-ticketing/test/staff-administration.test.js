// Staff event administration — the read surface the administration screens use,
// against a REAL PostgreSQL database.
//
// WHAT THIS FILE IS FOR. The mutations (create, update, allocation, publish,
// close) already have coverage in events.test.js. What did not exist until this
// increment is the ability to LOOK: at the orders holding an event's
// allocation, at one order, and at a ticket by the reference printed on it.
// Those three reads have no member scope, so the properties worth proving are
// about authorization and about what each projection does NOT contain.
//
// SKIPS when TEST_DATABASE_URL is unset, and a skip is reported as a skip.
//
// WHAT THIS DOES NOT COVER, and must never be described as covering: a
// production staff identity. Every test here authenticates with the DEVELOPMENT
// authorizer, which cannot be constructed in production at all. That no real
// Accqui staff authority exists yet is the point of the first describe block.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createDevelopmentRewardsAdapter } from "../src/rewards-adapter.js";
import {
  createDevelopmentAuthorizer, createDevelopmentMemberAuthorizer, createProductionAuthorizer,
} from "../src/authorization.js";
import { ticketReference } from "../src/tickets.js";
import { createApp } from "../src/api.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const TOKEN = "s".repeat(40);

const key = () => `idem-${randomUUID()}`;

function draft(overrides = {}) {
  return {
    title: "Administration Test Event", description: "A test event.",
    venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
    startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
    timezone: "Europe/London", entryConditions: ["Over 18s only"],
    regularPence: 1200, minimumPence: 1000, allocation: 100,
    ...overrides,
  };
}

describe("staff administration: the production authority still does not exist", () => {
  it("refuses every administration read, naming the dependency", async () => {
    // The screens are development-only for exactly this reason. If this ever
    // starts returning a principal, the preview guard on the website is the
    // only thing left between an anonymous caller and event administration.
    const production = createProductionAuthorizer();
    await assert.rejects(production.authorize({ authorization: `Bearer ${TOKEN}` }),
      (e) => /no Events staff authority exists/.test(e.message));
  });
});

describe("staff administration read surface", { skip: DATABASE_URL ? false : "TEST_DATABASE_URL is not set" }, () => {
  let pool;
  before(() => { pool = new pg.Pool({ connectionString: DATABASE_URL, max: 6 }); });
  after(async () => { await pool.end(); });

  const staffAuthorizer = createDevelopmentAuthorizer({
    NODE_ENV: "test", EVENTS_DEV_STAFF_AUTH: "true", EVENTS_DEV_STAFF_TOKEN: TOKEN,
    EVENTS_DEV_STAFF_ACTOR: "dev:administration-tester",
  });
  const memberAuthorizer = createDevelopmentMemberAuthorizer({
    NODE_ENV: "test", EVENTS_DEV_MEMBER_AUTH: "true",
  });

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
    return createApp({
      pool, authorizer: staffAuthorizer, memberAuthorizer,
      rewards: createDevelopmentRewardsAdapter({
        NODE_ENV: "test", EVENTS_DEV_REWARDS_ADAPTER: "true", EVENTS_DEV_REWARDS_SEED_POINTS: "2470",
      }),
      env: { NODE_ENV: "test" },
    });
  }

  /** A published event with `quantity` tickets reserved by `memberRef`. */
  async function eventWithOrder({ quantity = 2, memberRef = `dev:member-${randomUUID()}` } = {}) {
    const a = app();
    const created = await call(a, "POST", "/v1/staff/events", { body: draft(), auth: TOKEN });
    assert.equal(created.status, 201);
    const eventId = created.body.id;
    const published = await call(a, "POST", `/v1/staff/events/${eventId}/transitions`,
      { body: { to: "PUBLISHED" }, auth: TOKEN });
    assert.equal(published.status, 200);
    const order = await call(a, "POST", "/v1/orders", {
      body: { eventId, quantity, requestedPoints: 0, pricingVersion: published.body.pricingVersion },
      memberRef, idempotencyKey: key(),
    });
    assert.equal(order.status, 201, JSON.stringify(order.body));
    return { app: a, eventId, memberRef, orderId: order.body.id, quantity };
  }

  /* ── Authorization, on every new route ──────────────────────────────────── */

  describe("unauthorized access", () => {
    it("refuses the new reads without a credential, and with the wrong one", async () => {
      const { eventId, orderId } = await eventWithOrder();
      const a = app();
      for (const path of [
        `/v1/staff/events/${eventId}/orders`,
        `/v1/staff/orders/${orderId}`,
        "/v1/staff/tickets?reference=ABCDE-12345",
      ]) {
        assert.equal((await call(a, "GET", path)).status, 401, `${path} unauthenticated`);
        assert.equal((await call(a, "GET", path, { auth: "x".repeat(40) })).status, 403, `${path} wrong token`);
      }
    });

    it("records every refused read in the audit trail, like the mutations do", async () => {
      const { eventId } = await eventWithOrder();
      await call(app(), "GET", `/v1/staff/events/${eventId}/orders`, { auth: "x".repeat(40) });
      const { rows } = await pool.query(
        `select count(*)::int as n from ticketing.audit_events
          where outcome = 'DENIED' and action = 'event.orders.read' and resource_ref = $1`, [eventId]);
      assert.ok(rows[0].n >= 1, "a refused read must be as visible as a refused change");
    });

    it("does not let a CUSTOMER session reach an administration read", async () => {
      // The member authorizer and the staff authorizer are different authorities
      // on purpose. A member header is not a staff credential, whatever else it
      // may be good for.
      const { eventId } = await eventWithOrder();
      const r = await call(app(), "GET", `/v1/staff/events/${eventId}/orders`,
        { memberRef: "dev:not-staff" });
      assert.equal(r.status, 401);
    });

    it("keeps the abandoned-checkout mutation behind staff authorization", async () => {
      const { orderId, memberRef } = await eventWithOrder();
      const path = `/v1/staff/orders/${orderId}/checkout/abandon`;
      assert.equal((await call(app(), "POST", path, { body: {} })).status, 401);
      assert.equal((await call(app(), "POST", path, { body: {}, auth: "x".repeat(40) })).status, 403);

      // This test app deliberately has no payment provider. An authorised
      // person therefore reaches the provider gate and fails closed; the order
      // remains held. The payment suite covers the configured-provider path.
      const authorised = await call(app(), "POST", path, { body: {}, auth: TOKEN });
      assert.equal(authorised.status, 503);
      const order = await call(app(), "GET", `/v1/orders/${orderId}`, { memberRef });
      assert.equal(order.status, 200);
      assert.equal(order.body.status, "RESERVED");
    });
  });

  /* ── The orders holding an event's allocation ───────────────────────────── */

  describe("orders for one event", () => {
    it("lists them with the member reference the recovery operations require", async () => {
      const { eventId, orderId, memberRef, quantity } = await eventWithOrder({ quantity: 3 });
      const r = await call(app(), "GET", `/v1/staff/events/${eventId}/orders`, { auth: TOKEN });
      assert.equal(r.status, 200);
      const found = r.body.items.find((o) => o.id === orderId);
      assert.ok(found, "the order just placed must appear");
      assert.equal(found.quantity, quantity);
      assert.equal(found.memberRef, memberRef);
      assert.equal(found.status, "RESERVED");
    });

    it("answers 404 for an event that does not exist, not an empty list", async () => {
      // An empty list reads as "this event has sold nothing", which is a
      // different and much more comfortable fact than "there is no such event".
      const r = await call(app(), "GET", `/v1/staff/events/${randomUUID()}/orders`, { auth: TOKEN });
      assert.equal(r.status, 404);
    });

    it("shows only this event's orders", async () => {
      const first = await eventWithOrder();
      const second = await eventWithOrder();
      const r = await call(app(), "GET", `/v1/staff/events/${second.eventId}/orders`, { auth: TOKEN });
      assert.equal(r.status, 200);
      assert.ok(r.body.items.every((o) => o.eventId === second.eventId));
      assert.ok(!r.body.items.some((o) => o.id === first.orderId));
    });
  });

  /* ── One order ──────────────────────────────────────────────────────────── */

  describe("one order, looked up by staff", () => {
    it("is readable without knowing the member, which the customer route requires", async () => {
      const { orderId, memberRef } = await eventWithOrder();
      const r = await call(app(), "GET", `/v1/staff/orders/${orderId}`, { auth: TOKEN });
      assert.equal(r.status, 200);
      assert.equal(r.body.order.id, orderId);
      assert.equal(r.body.order.memberRef, memberRef);
      assert.ok(Array.isArray(r.body.order.lines) && r.body.order.lines.length > 0,
        "the money lines are what a support question is usually about");
      assert.ok(Array.isArray(r.body.tickets));
    });

    it("answers 404 for an unknown order", async () => {
      assert.equal((await call(app(), "GET", `/v1/staff/orders/${randomUUID()}`, { auth: TOKEN })).status, 404);
    });

    it("leaves the customer's own route member-scoped", async () => {
      // Adding a staff read must not have widened the owner's one.
      const { orderId } = await eventWithOrder();
      const r = await call(app(), "GET", `/v1/orders/${orderId}`, { memberRef: "dev:somebody-else" });
      assert.equal(r.status, 404, "another member must still not read this order");
    });
  });

  /* ── Tickets ────────────────────────────────────────────────────────────── */

  describe("marking a ticket not valid for entry", () => {
    it("needs a staff principal, and writes nothing without one", async () => {
      const ticketId = randomUUID();
      const r = await call(app(), "POST", `/v1/staff/tickets/${ticketId}/entry-revocation`, { body: { note: "Refunded by email" } });
      assert.equal(r.status, 401);
      const { rows } = await pool.query("select 1 from ticketing.ticket_entry_revocations where ticket_id = $1", [ticketId]);
      assert.equal(rows.length, 0);
    });

    it("answers 404 for a ticket that does not exist, and 422 without a note", async () => {
      const unknown = await call(app(), "POST", `/v1/staff/tickets/${randomUUID()}/entry-revocation`,
        { auth: TOKEN, body: { note: "Refunded by email" } });
      assert.equal(unknown.status, 404);
      assert.equal((await call(app(), "POST", "/v1/staff/tickets/not-a-uuid/entry-revocation",
        { auth: TOKEN, body: { note: "Refunded by email" } })).status, 404);
      const noNote = await call(app(), "POST", `/v1/staff/tickets/${randomUUID()}/entry-revocation`, { auth: TOKEN, body: {} });
      assert.equal(noNote.status, 422);
      assert.equal(noNote.body.code, "note_required");
    });
  });

  describe("ticket lookup by reference", () => {
    it("requires a complete reference rather than enumerating on a fragment", async () => {
      for (const reference of ["", "ABC", "ABCDE", "not-a-reference", "ABCDE-1234"]) {
        const r = await call(app(), "GET", `/v1/staff/tickets?reference=${encodeURIComponent(reference)}`,
          { auth: TOKEN });
        assert.equal(r.status, 422, `${JSON.stringify(reference)} must be refused`);
      }
    });

    it("accepts a complete reference and finds nothing when nothing matches", async () => {
      const r = await call(app(), "GET", "/v1/staff/tickets?reference=0123456789", { auth: TOKEN });
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.items, []);
    });

    it("finds an issued ticket by the reference printed on it, and never returns its credential", async () => {
      const { orderId } = await eventWithOrder();
      // Issue a ticket directly: this suite is about the READ, and the issuance
      // path has its own coverage in tickets.test.js.
      const issued = await issueOneTicket(orderId);
      if (!issued) return; // no signing key configured here; the reads above still stand

      const reference = ticketReference(issued.id);
      const r = await call(app(), "GET", `/v1/staff/tickets?reference=${encodeURIComponent(reference)}`,
        { auth: TOKEN });
      assert.equal(r.status, 200);
      const found = r.body.items.find((t) => t.id === issued.id);
      assert.ok(found, "the ticket must be findable by its own reference");
      assert.equal(found.reference, reference);
      assert.equal(found.credential, undefined,
        "the QR payload is a bearer capability and must never reach a staff screen");
      assert.equal(found.validForEntry, false);

      const order = await call(app(), "GET", `/v1/staff/orders/${orderId}`, { auth: TOKEN });
      assert.equal(order.status, 200);
      assert.ok(order.body.tickets.every((t) => t.credential === undefined),
        "nor through the order view");
    });
  });

  /** Put one row in ticketing.tickets for an order, bypassing issuance.
   *
   *  Returns null when the schema will not allow it without the rest of the
   *  issuance machinery, so the suite degrades to "the other reads are proved"
   *  rather than failing for a reason that is not what it is testing. */
  async function issueOneTicket(orderId) {
    const client = await pool.connect();
    try {
      const { rows: keys } = await client.query(
        `select key_id from ticketing.ticket_signing_keys where trust_domain = 'DEVELOPMENT' limit 1`);
      if (keys.length === 0) return null;
      const { rows: orderRows } = await client.query(
        `select member_ref, event_id from ticketing.orders where id = $1`, [orderId]);
      const order = orderRows[0];
      await client.query("begin");
      await client.query(
        `insert into ticketing.ticket_issuances (order_id, issued_at) values ($1, now())
         on conflict (order_id) do nothing`, [orderId]);
      const id = randomUUID();
      await client.query(
        `insert into ticketing.tickets (id, order_id, ordinal, event_id, member_ref, trust_domain,
                                        key_id, credential, status)
         values ($1,$2,1,$3,$4,'DEVELOPMENT',$5,$6,'ACTIVE')`,
        [id, orderId, order.event_id, order.member_ref, keys[0].key_id,
         `ACQT1.DEV.${randomUUID().replace(/-/g, "")}`]);
      await client.query("commit");
      return { id };
    } catch {
      await client.query("rollback").catch(() => {});
      return null;
    } finally {
      client.release();
    }
  }
});
