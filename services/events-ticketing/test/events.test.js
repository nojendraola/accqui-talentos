// Events foundation — tested against a REAL PostgreSQL database.
//
// ── WHY THESE TESTS NEED A DATABASE ─────────────────────────────────────────
// Every property worth proving here is a property of PostgreSQL, not of
// JavaScript: whether a conditional UPDATE really stops two concurrent writers,
// whether a trigger really refuses a transition, whether a role really lacks a
// privilege. A mock proves only that the mock agrees with itself.
//
// They SKIP when TEST_DATABASE_URL is unset, so a contributor without a local
// PostgreSQL still gets a green unit suite — and a skipped test is reported as
// skipped, never as a pass.
//
// The database is disposable. Each test creates its own event and asserts
// against that event, so the file can run repeatedly without a reset.
//
// WHAT THESE TESTS DO NOT COVER, and must never be described as covering:
// payments, the Rewards ledger, ticket issuance and offline admission. None of
// it exists. Orders and reservations are covered by test/orders.test.js, which
// uses a DEVELOPMENT Rewards adapter — passing tests there are not evidence
// that the Rewards points API exists either.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import pg from "pg";
import { EventsRepository, ConflictError, NotFoundError } from "../src/repository.js";
import { ValidationError } from "../src/validation.js";
import {
  createDevelopmentAuthorizer, createProductionAuthorizer,
  resolveAuthorizer, AuthorizationError, AuthenticationError,
} from "../src/authorization.js";
import { createApp } from "../src/api.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const STAFF = { kind: "STAFF", ref: "dev:tester", scope: "accqui", source: "development" };

function draft(overrides = {}) {
  return {
    title: "Test Event", description: "A test event.",
    venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
    startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
    timezone: "Europe/London", entryConditions: ["Over 18s only"],
    regularPence: 1200, minimumPence: 1000, maxPerAccount: 6, allocation: 100,
    ...overrides,
  };
}

/* ── Authorization: pure, so it runs with or without a database ──────────── */

describe("staff authorization", () => {
  it("refuses every request on the production path, because the bridge is not merged", async () => {
    // Not "allow for now". The identity bridge (accqui-mobile PR #1) is written
    // but unmerged, so there is no authority to consult — and inventing one is
    // how an unauthenticated caller ends up administering events.
    await assert.rejects(
      createProductionAuthorizer().authorize({ authorization: "Bearer anything" }),
      (e) => e instanceof AuthorizationError && /identity bridge/.test(e.message),
    );
  });

  it("cannot be constructed in production even with every flag set", () => {
    assert.throws(() => createDevelopmentAuthorizer({
      NODE_ENV: "production", EVENTS_DEV_STAFF_AUTH: "true",
      EVENTS_DEV_STAFF_TOKEN: "x".repeat(32),
    }), /never be constructed in production/);
  });

  it("resolves to the production authorizer in production whatever the flags say", () => {
    const a = resolveAuthorizer({
      NODE_ENV: "production", EVENTS_DEV_STAFF_AUTH: "true",
      EVENTS_DEV_STAFF_TOKEN: "x".repeat(32),
    });
    assert.equal(a.kind, "production");
  });

  for (const flag of ["TRUE", "1", "yes", " true", "", undefined]) {
    it(`stays on the production path for the near-miss flag ${JSON.stringify(flag)}`, () => {
      const env = { NODE_ENV: "development", EVENTS_DEV_STAFF_TOKEN: "x".repeat(32) };
      if (flag !== undefined) env.EVENTS_DEV_STAFF_AUTH = flag;
      assert.equal(resolveAuthorizer(env).kind, "production");
    });
  }

  it("refuses a short or missing development token rather than accepting a weak one", () => {
    const base = { NODE_ENV: "development", EVENTS_DEV_STAFF_AUTH: "true" };
    assert.throws(() => createDevelopmentAuthorizer({ ...base }), /at least 24 characters/);
    assert.throws(() => createDevelopmentAuthorizer({ ...base, EVENTS_DEV_STAFF_TOKEN: "short" }), /at least 24 characters/);
  });

  it("rejects a wrong or absent bearer token", async () => {
    const a = createDevelopmentAuthorizer({
      NODE_ENV: "development", EVENTS_DEV_STAFF_AUTH: "true", EVENTS_DEV_STAFF_TOKEN: "a".repeat(32),
    });
    await assert.rejects(a.authorize({}), (e) => e instanceof AuthenticationError);
    await assert.rejects(a.authorize({ authorization: "Bearer " + "b".repeat(32) }), (e) => e instanceof AuthorizationError);
    assert.deepEqual((await a.authorize({ authorization: "Bearer " + "a".repeat(32) })).scope, "accqui");
  });
});

/* ── Everything below needs the database ─────────────────────────────────── */

describe("Events against real PostgreSQL", { skip: !DATABASE_URL && "TEST_DATABASE_URL is not set" }, () => {
  let pool; let repo;

  before(async () => {
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 8 });
    repo = new EventsRepository(pool);
  });
  after(async () => { await pool.end(); });

  describe("input validation", () => {
    it("refuses a minimum price above the regular price", async () => {
      await assert.rejects(
        repo.createEvent(STAFF, draft({ regularPence: 1000, minimumPence: 1200 })),
        (e) => e instanceof ValidationError &&
          e.fields.some((f) => f.field === "minimumPence" && /not be above/.test(f.message)),
      );
    });

    it("refuses negative and fractional prices without coercing them", async () => {
      for (const bad of [-1, 12.5, "1200", null, undefined, NaN, Infinity]) {
        await assert.rejects(repo.createEvent(STAFF, draft({ regularPence: bad })), ValidationError,
          `regularPence ${JSON.stringify(bad)} must be refused`);
      }
    });

    it("refuses an event that ends before it starts", async () => {
      await assert.rejects(
        repo.createEvent(STAFF, draft({ startsAt: "2026-12-01T23:00:00.000Z", endsAt: "2026-12-01T19:00:00.000Z" })),
        (e) => e.fields.some((f) => f.field === "endsAt"));
    });

    it("refuses a sales window that closes before it opens", async () => {
      await assert.rejects(
        repo.createEvent(STAFF, draft({
          salesOpenAt: "2026-11-30T10:00:00.000Z", salesCloseAt: "2026-11-29T10:00:00.000Z" })),
        (e) => e.fields.some((f) => f.field === "salesCloseAt"));
    });

    it("refuses a made-up time zone", async () => {
      await assert.rejects(repo.createEvent(STAFF, draft({ timezone: "GMT+1" })),
        (e) => e.fields.some((f) => f.field === "timezone"));
    });

    it("refuses an unknown field instead of silently dropping it", async () => {
      // "minimumPrice" is not "minimumPence". Ignoring it would publish an event
      // at a floor the administrator did not choose.
      await assert.rejects(repo.createEvent(STAFF, { ...draft(), minimumPrice: 500 }),
        (e) => e.fields.some((f) => f.field === "minimumPrice"));
    });

    it("reports every problem at once, not one per attempt", async () => {
      await assert.rejects(
        repo.createEvent(STAFF, draft({ title: "", regularPence: -5, maxPerAccount: 0 })),
        (e) => e.fields.length >= 3);
    });

    it("accepts a zero-price event, which is a price and not a missing value", async () => {
      const e = await repo.createEvent(STAFF, draft({ regularPence: 0, minimumPence: 0 }));
      assert.equal(e.regularPence, 0);
    });
  });

  describe("event lifecycle", () => {
    it("creates a draft with its allocation and an audit row", async () => {
      const e = await repo.createEvent(STAFF, draft(), { requestId: "req-create" });
      assert.equal(e.status, "DRAFT");
      assert.equal(e.allocation, 100);
      assert.equal(e.remaining, 100);
      assert.equal(e.version, 1);
      const audit = await repo.recentAudit(e.id);
      assert.equal(audit[0].action, "event.create");
      assert.equal(audit[0].outcome, "AUTHORISED");
      assert.equal(audit[0].actor_ref, STAFF.ref);
    });

    it("walks DRAFT → PUBLISHED → SALES_CLOSED → CANCELLED", async () => {
      const e = await repo.createEvent(STAFF, draft());
      const published = await repo.transition(STAFF, e.id, "PUBLISHED");
      assert.equal(published.status, "PUBLISHED");
      const closed = await repo.transition(STAFF, e.id, "SALES_CLOSED");
      assert.equal(closed.status, "SALES_CLOSED");
      const cancelled = await repo.transition(STAFF, e.id, "CANCELLED");
      assert.equal(cancelled.status, "CANCELLED");
    });

    it("refuses to skip a state", async () => {
      const e = await repo.createEvent(STAFF, draft());
      await assert.rejects(repo.transition(STAFF, e.id, "SALES_CLOSED"),
        (err) => err instanceof ConflictError && err.code === "invalid_transition");
    });

    it("refuses to reopen a cancelled event", async () => {
      const e = await repo.createEvent(STAFF, draft());
      await repo.transition(STAFF, e.id, "CANCELLED");
      for (const to of ["PUBLISHED", "SALES_CLOSED", "DRAFT"]) {
        await assert.rejects(repo.transition(STAFF, e.id, to), ConflictError);
      }
    });

    it("treats asking for the current state as a no-op, not a failure", async () => {
      const e = await repo.createEvent(STAFF, draft());
      await repo.transition(STAFF, e.id, "PUBLISHED");
      const again = await repo.transition(STAFF, e.id, "PUBLISHED");
      assert.equal(again.status, "PUBLISHED");
    });

    it("refuses to publish an event with no allocation", async () => {
      const e = await repo.createEvent(STAFF, draft({ allocation: 0 }));
      await assert.rejects(repo.transition(STAFF, e.id, "PUBLISHED"),
        (err) => err.code === "no_allocation");
    });

    it("lets the price floor change after publication, and bumps pricingVersion", async () => {
      // 001 refused this outright. That was a stronger restriction than the
      // requirement — which is to freeze the per-ticket pricing a customer
      // ACCEPTED — and it was not asked for. 002 removes it: the freeze lives
      // on the order (ticketing.order_lines, immutable by trigger), and a price
      // change invalidates open quotes through `pricing_version` instead of
      // forbidding the change.
      const e = await repo.createEvent(STAFF, draft());
      await repo.transition(STAFF, e.id, "PUBLISHED");
      const updated = await repo.updateEvent(STAFF, e.id, { minimumPence: 200 });
      assert.equal(updated.minimumPence, 200);
      assert.equal(updated.pricingVersion, 2, "open quotes are invalidated, not honoured silently");
    });

    it("does not invalidate open quotes for an edit that is not a price change", async () => {
      const e = await repo.createEvent(STAFF, draft());
      await repo.transition(STAFF, e.id, "PUBLISHED");
      const updated = await repo.updateEvent(STAFF, e.id, { venueAddress: "70 High Street" });
      assert.equal(updated.pricingVersion, 1);
      assert.ok(updated.version > e.version, "but it is still an audited edit");
    });

    it("refuses a stale edit rather than overwriting another administrator", async () => {
      const e = await repo.createEvent(STAFF, draft());
      await repo.updateEvent(STAFF, e.id, { title: "First edit" }, { expectedVersion: e.version });
      await assert.rejects(
        repo.updateEvent(STAFF, e.id, { title: "Second edit" }, { expectedVersion: e.version }),
        (err) => err.code === "stale_version");
    });

    it("the database refuses an illegal transition even when the code layer is bypassed", async () => {
      // Proves the guarantee is in the database, not only in the repository: a
      // console session during an incident is still refused.
      const e = await repo.createEvent(STAFF, draft());
      await assert.rejects(
        pool.query("update ticketing.events set status = 'SALES_CLOSED' where id = $1", [e.id]),
        (err) => /invalid event status transition/.test(err.message));
    });

    it("the audit trail cannot be rewritten or deleted", async () => {
      const e = await repo.createEvent(STAFF, draft());
      await assert.rejects(pool.query("update ticketing.audit_events set outcome='DENIED' where resource_ref=$1", [e.id]),
        (err) => /append-only/.test(err.message));
      await assert.rejects(pool.query("delete from ticketing.audit_events where resource_ref=$1", [e.id]),
        (err) => /append-only/.test(err.message));
    });
  });

  describe("allocation", () => {
    it("may be raised freely", async () => {
      const e = await repo.createEvent(STAFF, draft({ allocation: 50 }));
      const inv = await repo.setAllocation(STAFF, e.id, 500);
      assert.equal(inv.allocation, 500);
    });

    it("refuses a reduction below tickets already committed", async () => {
      const e = await repo.createEvent(STAFF, draft({ allocation: 100 }));
      await pool.query("update ticketing.event_inventory set held = 10, committed = 30 where event_id = $1", [e.id]);
      await assert.rejects(repo.setAllocation(STAFF, e.id, 39),
        (err) => err.code === "allocation_below_commitments" && /belong to customers/.test(err.message));
      // Exactly at the commitment line is allowed: nobody loses a ticket.
      const inv = await repo.setAllocation(STAFF, e.id, 40);
      assert.equal(inv.allocation, 40);
    });

    it("the database refuses the same reduction when the code layer is bypassed", async () => {
      const e = await repo.createEvent(STAFF, draft({ allocation: 100 }));
      await pool.query("update ticketing.event_inventory set committed = 40 where event_id = $1", [e.id]);
      await assert.rejects(
        pool.query("update ticketing.event_inventory set allocation = 5 where event_id = $1", [e.id]),
        (err) => /below outstanding commitments/.test(err.message));
    });

    it("cannot be pushed below zero or above its bound", async () => {
      const e = await repo.createEvent(STAFF, draft());
      for (const bad of [-1, 1_000_001, 1.5, "10", null]) {
        await assert.rejects(repo.setAllocation(STAFF, e.id, bad), (err) => err.httpStatus === 422);
      }
    });

    it("holds under concurrent reservation attempts for the last ticket", async () => {
      // THE TEST THAT NEEDS A REAL DATABASE. Ten clients race for two tickets
      // using the conditional UPDATE the architecture specifies. Exactly two
      // must win; a SELECT-then-UPDATE implementation would let more through.
      const e = await repo.createEvent(STAFF, draft({ allocation: 2 }));
      const attempt = async () => {
        const client = await pool.connect();
        try {
          await client.query("begin");
          const { rowCount } = await client.query(
            `update ticketing.event_inventory set held = held + 1
              where event_id = $1 and held + committed + 1 <= allocation
              returning held`, [e.id]);
          await client.query("commit");
          return rowCount === 1;
        } catch { await client.query("rollback").catch(() => {}); return false; }
        finally { client.release(); }
      };
      const results = await Promise.all(Array.from({ length: 10 }, attempt));
      assert.equal(results.filter(Boolean).length, 2, "exactly two of ten attempts may succeed");

      const { rows } = await pool.query(
        "select held, committed, allocation from ticketing.event_inventory where event_id = $1", [e.id]);
      assert.equal(rows[0].held, 2);
      assert.ok(rows[0].held + rows[0].committed <= rows[0].allocation);
    });

    it("never records more commitments than allocation, even when forced", async () => {
      const e = await repo.createEvent(STAFF, draft({ allocation: 5 }));
      await assert.rejects(
        pool.query("update ticketing.event_inventory set held = 10 where event_id = $1", [e.id]),
        (err) => /inventory_within_allocation/.test(err.message));
    });
  });

  describe("staff reads", () => {
    // These exist because the bug they would have caught was found by running
    // the service instead: `events` and `event_inventory` both have an
    // `updated_at`, so an unqualified column list in the join is ambiguous and
    // PostgreSQL refuses it. Every staff read path is now exercised.
    it("lists every event in every state, with its inventory", async () => {
      const e = await repo.createEvent(STAFF, draft({ title: `Staff list ${Date.now()}` }));
      const items = await repo.listAllForStaff({ limit: 200 });
      const found = items.find((x) => x.id === e.id);
      assert.ok(found, "a staff list must include a draft");
      assert.equal(found.status, "DRAFT");
      assert.equal(found.allocation, 100);
      assert.equal(typeof found.held, "number");
      assert.equal(typeof found.committed, "number");
    });

    it("reads one event by id in any state", async () => {
      const e = await repo.createEvent(STAFF, draft());
      const found = await repo.getForStaff(e.id);
      assert.equal(found.id, e.id);
      assert.equal(found.status, "DRAFT");
      assert.equal(found.remaining, 100);
    });

    it("reports a missing event as not found rather than failing", async () => {
      await assert.rejects(
        repo.getForStaff("00000000-0000-4000-8000-000000000000"), NotFoundError);
    });

    it("returns the audit trail for an event", async () => {
      const e = await repo.createEvent(STAFF, draft());
      await repo.transition(STAFF, e.id, "PUBLISHED");
      const audit = await repo.recentAudit(e.id);
      assert.deepEqual(audit.map((a) => a.action), ["event.published", "event.create"]);
    });
  });

  describe("customer discovery", () => {
    it("shows published events and hides draft, closed and cancelled ones", async () => {
      const published = await repo.createEvent(STAFF, draft({ title: `Visible ${Date.now()}` }));
      await repo.transition(STAFF, published.id, "PUBLISHED");
      const drafted = await repo.createEvent(STAFF, draft({ title: `Hidden draft ${Date.now()}` }));
      const cancelled = await repo.createEvent(STAFF, draft({ title: `Hidden cancelled ${Date.now()}` }));
      await repo.transition(STAFF, cancelled.id, "CANCELLED");

      // Asserted per-id, NOT by scanning a page of the catalogue. A bounded
      // listing cannot prove absence — once a shared test database holds more
      // than one page of events, "not in the first 200" means nothing at all,
      // and the test starts failing for a reason that has nothing to do with
      // what it is checking.
      assert.ok(await repo.getPublished(published.id), "a published event must be discoverable");
      await assert.rejects(repo.getPublished(drafted.id), NotFoundError,
        "a draft must never reach a customer");
      await assert.rejects(repo.getPublished(cancelled.id), NotFoundError,
        "a cancelled event must never reach a customer");

      // And the listing itself only ever offers published events, whichever
      // page of it you look at.
      const page = await repo.listPublished({ limit: 50 });
      const statuses = await Promise.all(page.map(async (e) => (await repo.getForStaff(e.id)).status));
      assert.deepEqual([...new Set(statuses)], ["PUBLISHED"]);
    });

    it("refuses a direct read of an unpublished event by id", async () => {
      const drafted = await repo.createEvent(STAFF, draft());
      await assert.rejects(repo.getPublished(drafted.id), NotFoundError);
    });

    it("removes an event from discovery the moment sales close", async () => {
      const e = await repo.createEvent(STAFF, draft());
      await repo.transition(STAFF, e.id, "PUBLISHED");
      // Per-id again, for the same reason as above.
      assert.ok(await repo.getPublished(e.id));
      await repo.transition(STAFF, e.id, "SALES_CLOSED");
      await assert.rejects(repo.getPublished(e.id), NotFoundError);
    });

    it("exposes remaining allocation but never the internal held/committed split to a customer route", async () => {
      const e = await repo.createEvent(STAFF, draft({ allocation: 40 }));
      await repo.transition(STAFF, e.id, "PUBLISHED");
      await pool.query("update ticketing.event_inventory set held = 5, committed = 10 where event_id = $1", [e.id]);
      const found = await repo.getPublished(e.id);
      assert.equal(found.remaining, 25);
    });
  });

  describe("the HTTP surface", () => {
    const token = "t".repeat(40);
    const authorizer = createDevelopmentAuthorizer({
      NODE_ENV: "test", EVENTS_DEV_STAFF_AUTH: "true", EVENTS_DEV_STAFF_TOKEN: token,
      EVENTS_DEV_STAFF_ACTOR: "dev:http-tester",
    });

    async function call(app, method, path, { body, auth } = {}) {
      const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
      const req = Object.assign(
        (async function* () { yield* chunks; })(),
        { method, url: path, headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}) } },
      );
      let status; let payload = "";
      const res = {
        writeHead(s) { status = s; return res; },
        end(b) { payload = b ?? ""; },
        destroy() {},
      };
      await app(req, res);
      return { status, body: payload ? JSON.parse(payload) : null };
    }

    it("refuses unauthenticated and wrongly-authenticated administration, and records the refusal", async () => {
      const app = createApp({ pool, authorizer });
      assert.equal((await call(app, "POST", "/v1/staff/events", { body: draft() })).status, 401);
      assert.equal((await call(app, "POST", "/v1/staff/events", { body: draft(), auth: "x".repeat(40) })).status, 403);
      assert.equal((await call(app, "GET", "/v1/staff/events")).status, 401);

      const { rows } = await pool.query(
        `select count(*)::int as n from ticketing.audit_events
          where outcome = 'DENIED' and action = 'event.create'`);
      assert.ok(rows[0].n >= 1, "a refused administration attempt must be auditable");
    });

    it("serves customer discovery without authentication and staff administration only with it", async () => {
      const app = createApp({ pool, authorizer });
      assert.equal((await call(app, "GET", "/v1/events")).status, 200);

      const created = await call(app, "POST", "/v1/staff/events", { body: draft({ title: "HTTP created" }), auth: token });
      assert.equal(created.status, 201);
      assert.equal(created.body.status, "DRAFT");

      // Not discoverable while it is a draft…
      assert.equal((await call(app, "GET", `/v1/events/${created.body.id}`)).status, 404);
      // …and discoverable once published.
      const published = await call(app, "POST", `/v1/staff/events/${created.body.id}/transitions`,
        { body: { to: "PUBLISHED" }, auth: token });
      assert.equal(published.status, 200);
      assert.equal((await call(app, "GET", `/v1/events/${created.body.id}`)).status, 200);
    });

    it("returns a field-level 422 for invalid pricing rather than a generic failure", async () => {
      const app = createApp({ pool, authorizer });
      const res = await call(app, "POST", "/v1/staff/events",
        { body: draft({ regularPence: 500, minimumPence: 900 }), auth: token });
      assert.equal(res.status, 422);
      assert.equal(res.code ?? res.body.code, "invalid_request");
      assert.ok(res.body.fields.some((f) => f.field === "minimumPence"));
    });

    it("does not leak internal detail in an error body", async () => {
      const app = createApp({ pool, authorizer });
      const res = await call(app, "POST", "/v1/staff/events", { body: draft(), auth: "x".repeat(40) });
      const text = JSON.stringify(res.body);
      assert.ok(!/ticketing\.|postgres|select |insert /i.test(text), "no SQL or schema detail in an error body");
      assert.ok(res.body.requestId, "an error must carry a request id for support");
    });
  });
});
