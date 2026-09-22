// Administration authority and door authority, in one database, over the real
// HTTP routes.
//
// ── WHY THIS FILE EXISTS ───────────────────────────────────────────────────
// Two grant systems were built on branches that could not see each other:
//
//   * `ticketing.event_staff_grants` (migration 010, PR #50) — PER-EVENT
//     authority to work a door: register a phone, prepare a pack, resolve an
//     admission conflict.
//   * `ticketing.administration_grants` (migration 013, PR #69) — PROGRAMME-WIDE
//     authority to create events, set the floor Accqui sells against and change
//     the allocation Accqui paid for.
//
// Each branch could assert its own half and said so honestly; neither could
// assert that holding one confers nothing of the other, because neither had
// both tables. This is the first tree that does.
//
// SKIPS when TEST_DATABASE_URL is unset, and a skip is reported as a skip.
//
// ── WHAT IS SIMULATED, AND MUST NEVER BE REPORTED OTHERWISE ────────────────
// Both identity seams. The administration authorizer here is the Rewards
// stand-in (a token table answering the way the real service does, refusals
// included); the event-staff authorizer is the DEVELOPMENT one, which takes a
// reference from a header — there is no production event-staff identity on any
// branch, and `createProductionEventStaffAuthorizer` still refuses every
// request. What is REAL: both grant tables and their constraints, both
// authorization code paths, the audit rows, and the restricted database role.
//
// So this proves the SEPARATION OF AUTHORITY, not hosted authentication.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  createRewardsStaffAuthorizer, createDevelopmentEventStaffAuthorizer,
  createProductionEventStaffAuthorizer, AuthorizationError,
} from "../src/authorization.js";
import { EVENTS_ADMIN } from "../src/administration.js";
import { createApp } from "../src/api.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

const memberRef = () => `accqui:${randomUUID()}`;

describe("administration and door authority are separate",
  { skip: DATABASE_URL ? false : "TEST_DATABASE_URL is not set" }, () => {
  let pool;
  before(() => { pool = new pg.Pool({ connectionString: DATABASE_URL, max: 8 }); });
  after(async () => { await pool.end(); });

  /** Sessions the Rewards stand-in knows about. */
  const sessions = new Map();
  const rewards = {
    kind: "stub",
    async resolveMember({ memberToken }) {
      const answer = sessions.get(memberToken);
      // What the real contract says, not a bare refusal: the adapter refuses a
      // missing token itself as `customer_session_required`, and Rewards answers
      // an unknown one with 401 `customer_session_invalid`. A refusal with no code
      // is not a verdict on the session and is (correctly) 503, not 401.
      if (!answer) {
        throw Object.assign(new Error("no"), {
          name: "RewardsRefusedError",
          code: memberToken ? "customer_session_invalid" : "customer_session_required",
        });
      }
      return { memberRef: answer };
    },
  };

  function app() {
    return createApp({
      pool,
      authorizer: createRewardsStaffAuthorizer(rewards),
      eventStaffAuthorizer: createDevelopmentEventStaffAuthorizer({
        NODE_ENV: "test", EVENTS_DEV_EVENT_STAFF_AUTH: "true",
      }),
      scanningTiming: {
        checkoutWindowSeconds: 60,
        earliestPreparationSecondsBeforeStart: 30 * 24 * 3600,
        packGraceAfterEndSeconds: 2 * 3600,
        label: "development",
      },
      env: { NODE_ENV: "test" },
    });
  }

  /**
   * One call.
   *
   * `session` is an administration credential (a bearer token the Rewards
   * stand-in can resolve). `doorRef` is an event-staff reference, presented in
   * the header that seam reads. They are DIFFERENT CREDENTIALS ON DIFFERENT
   * HEADERS, which is the first half of the separation — and a test may send
   * both at once, which is how "does one leak into the other" gets asked.
   */
  async function call(method, path, { body, session, doorRef } = {}) {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
    const req = Object.assign(
      (async function* () { yield* chunks; })(),
      { method, url: path, headers: {
        ...(session ? { authorization: `Bearer ${session}` } : {}),
        ...(doorRef ? { "x-accqui-dev-staff-ref": doorRef } : {}),
      } },
    );
    let status; let payload = "";
    const res = { writeHead(s) { status = s; return res; }, end(b) { payload = b ?? ""; }, destroy() {} };
    await app()(req, res);
    return { status, body: payload ? JSON.parse(payload) : null };
  }

  /** A person: one durable identity, usable as either kind of credential. */
  async function person({ administers = false } = {}) {
    const ref = memberRef();
    const session = randomUUID();
    sessions.set(session, ref);
    if (administers) {
      await pool.query(
        `insert into ticketing.administration_grants (member_ref, role, granted_by)
         values ($1,$2,'test:bootstrap')`, [ref, EVENTS_ADMIN]);
    }
    // `ref` is the SAME STRING in both worlds. Both grant tables accept its
    // shape, so nothing about the identity itself keeps the two apart — only
    // the grants do, which is exactly what is under test.
    return { ref, session, doorRef: ref };
  }

  const draft = (overrides = {}) => ({
    title: `Separation ${randomUUID().slice(0, 8)}`, description: "A test event.",
    venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
    startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
    timezone: "Europe/London", entryConditions: [], regularPence: 1200,
    minimumPence: 1000, allocation: 50, ...overrides,
  });

  /** An event, created and published by an administrator. */
  async function publishedEvent(administrator) {
    const created = await call("POST", "/v1/staff/events",
      { body: draft(), session: administrator.session });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const published = await call("POST", `/v1/staff/events/${created.body.id}/transitions`,
      { body: { to: "PUBLISHED" }, session: administrator.session });
    assert.equal(published.status, 200, JSON.stringify(published.body));
    return created.body.id;
  }

  /** Give somebody a door role on one event, through the real staff route. */
  async function grantDoorRole(administrator, eventId, who, role) {
    const granted = await call("POST", `/v1/staff/events/${eventId}/staff-grants`,
      { body: { staffRef: who.doorRef, role }, session: administrator.session });
    assert.equal(granted.status, 200, JSON.stringify(granted.body));
    return granted.body.items;
  }

  /* ── 1. An administrator cannot work a door ───────────────────────────── */

  describe("an Events administrator with no grant for an event", () => {
    it("cannot operate its scanner, even presenting the same identity", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);

      // They really can administer it.
      assert.equal((await call("GET", `/v1/staff/events/${eventId}`,
        { session: administrator.session })).status, 200);

      // The same person, the same identity string, on the door routes.
      for (const [method, path, body] of [
        ["GET", `/v1/event-staff/events/${eventId}/scanning`],
        ["POST", `/v1/event-staff/events/${eventId}/devices`, { label: "Phone" }],
        ["POST", `/v1/event-staff/events/${eventId}/packs`],
        ["POST", `/v1/event-staff/events/${eventId}/close-sales`],
      ]) {
        const r = await call(method, path, { body, doorRef: administrator.doorRef });
        assert.equal(r.status, 403, `${method} ${path} must be refused`);
        assert.match(r.body.message, /do not have this role for this event/i);
      }
    });

    it("gets nowhere by presenting an administration session to a door route", async () => {
      // The two seams read DIFFERENT HEADERS. An administration bearer token is
      // not an event-staff credential and is not even looked at there.
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const r = await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { session: administrator.session });
      assert.equal(r.status, 401);
    });

    it("has the refusal recorded against them by name", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { doorRef: administrator.doorRef });
      const { rows } = await pool.query(
        `select action, outcome from ticketing.audit_events
          where actor_ref = $1 and resource_ref = $2 and outcome = 'DENIED'`,
        [administrator.ref, eventId]);
      assert.ok(rows.length >= 1, "a refused door attempt must be attributable");
    });
  });

  /* ── 2. A door operator cannot administer ─────────────────────────────── */

  describe("a scanner operator", () => {
    it("cannot administer events, anywhere", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const operator = await person();
      await grantDoorRole(administrator, eventId, operator, "SCANNER_OPERATOR");

      // The door role works.
      assert.equal((await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { doorRef: operator.doorRef })).status, 200);

      // And confers nothing on the administration surface — including the
      // route that hands OUT door roles, which is an administration act.
      for (const [method, path, body] of [
        ["GET", "/v1/staff/events"],
        ["POST", "/v1/staff/events", draft()],
        ["GET", `/v1/staff/events/${eventId}`],
        ["PATCH", `/v1/staff/events/${eventId}`, { title: "Renamed", expectedVersion: 2 }],
        ["POST", `/v1/staff/events/${eventId}/allocation`, { allocation: 5 }],
        ["POST", `/v1/staff/events/${eventId}/transitions`, { to: "SALES_CLOSED", expectedVersion: 2 }],
        ["GET", "/v1/staff/administration"],
        ["GET", `/v1/staff/events/${eventId}/staff-grants`],
        ["POST", `/v1/staff/events/${eventId}/staff-grants`,
          { staffRef: operator.doorRef, role: "EVENT_MANAGER" }],
      ]) {
        const r = await call(method, path, { body, session: operator.session });
        assert.equal(r.status, 403, `${method} ${path} must be refused`);
      }
    });

    it("cannot promote themselves by holding EVENT_MANAGER either", async () => {
      // The more powerful door role is still a door role.
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const manager = await person();
      await grantDoorRole(administrator, eventId, manager, "EVENT_MANAGER");

      assert.equal((await call("POST", `/v1/event-staff/events/${eventId}/close-sales`,
        { doorRef: manager.doorRef })).status, 200, "the door role works");
      assert.equal((await call("GET", "/v1/staff/events",
        { session: manager.session })).status, 403);
      assert.equal((await call("POST", `/v1/staff/events/${eventId}/staff-grants`,
        { body: { staffRef: manager.doorRef, role: "EVENT_MANAGER" }, session: manager.session })).status,
      403, "granting door roles is an administration act");
    });

    it("cannot be written an administration grant by the vocabulary either", async () => {
      // Structural, not careful: neither CHECK accepts the other's values, so a
      // door role cannot be spelled into the administration table and
      // EVENTS_ADMIN cannot be spelled into a per-event grant.
      const who = memberRef();
      await assert.rejects(pool.query(
        `insert into ticketing.administration_grants (member_ref, role, granted_by)
         values ($1,'SCANNER_OPERATOR','test')`, [who]), /administration_grant_role/);
      await assert.rejects(pool.query(
        `insert into ticketing.administration_grants (member_ref, role, granted_by)
         values ($1,'EVENT_MANAGER','test')`, [who]), /administration_grant_role/);

      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      await assert.rejects(pool.query(
        `insert into ticketing.event_staff_grants (event_id, staff_ref, role, granted_by)
         values ($1,$2,'EVENTS_ADMIN','test')`, [eventId, who]), /staff_grant_role/);
    });
  });

  /* ── 3. A door role is scoped to ONE event ────────────────────────────── */

  describe("an operator granted event A", () => {
    it("cannot prepare or access event B", async () => {
      const administrator = await person({ administers: true });
      const eventA = await publishedEvent(administrator);
      const eventB = await publishedEvent(administrator);
      const manager = await person();
      await grantDoorRole(administrator, eventA, manager, "EVENT_MANAGER");

      // Event A: in.
      assert.equal((await call("GET", `/v1/event-staff/events/${eventA}/scanning`,
        { doorRef: manager.doorRef })).status, 200);

      // Event B: out, on every door route.
      for (const [method, path, body] of [
        ["GET", `/v1/event-staff/events/${eventB}/scanning`],
        ["POST", `/v1/event-staff/events/${eventB}/devices`, { label: "Phone" }],
        ["POST", `/v1/event-staff/events/${eventB}/packs`],
        ["POST", `/v1/event-staff/events/${eventB}/close-sales`],
        ["POST", `/v1/event-staff/events/${eventB}/reconcile-checkouts`],
      ]) {
        const r = await call(method, path, { body, doorRef: manager.doorRef });
        assert.equal(r.status, 403, `${method} ${path} on the other event must be refused`);
      }
    });

    it("sees only event A in their own list", async () => {
      const administrator = await person({ administers: true });
      const eventA = await publishedEvent(administrator);
      const eventB = await publishedEvent(administrator);
      const operator = await person();
      await grantDoorRole(administrator, eventA, operator, "SCANNER_OPERATOR");

      const r = await call("GET", "/v1/event-staff/events", { doorRef: operator.doorRef });
      assert.equal(r.status, 200);
      const ids = r.body.items.map((e) => e.id);
      assert.ok(ids.includes(eventA));
      assert.ok(!ids.includes(eventB), "an event they have no role on must not be listed");
    });

    it("cannot reach event B's device by asking event A", async () => {
      // The device belongs to an event; naming a different event in the path
      // must not find it.
      const administrator = await person({ administers: true });
      const eventA = await publishedEvent(administrator);
      const eventB = await publishedEvent(administrator);
      const manager = await person();
      await grantDoorRole(administrator, eventA, manager, "EVENT_MANAGER");
      await grantDoorRole(administrator, eventB, manager, "EVENT_MANAGER");

      const device = await call("POST", `/v1/event-staff/events/${eventB}/devices`,
        { body: { label: "B phone" }, doorRef: manager.doorRef });
      assert.equal(device.status, 201, JSON.stringify(device.body));

      const crossed = await call("POST",
        `/v1/event-staff/events/${eventA}/devices/${device.body.deviceId}/activate`,
        { doorRef: manager.doorRef });
      assert.ok(crossed.status === 404 || crossed.status === 409,
        `activating another event's device must not succeed (got ${crossed.status})`);
    });
  });

  /* ── 4. Revocation blocks the NEXT online request ─────────────────────── */

  describe("a revoked grant", () => {
    it("blocks the next administration request", async () => {
      const administrator = await person({ administers: true });
      assert.equal((await call("GET", "/v1/staff/events",
        { session: administrator.session })).status, 200);

      await pool.query(
        `update ticketing.administration_grants set revoked_by = 'test', revoked_at = now()
          where member_ref = $1 and revoked_at is null`, [administrator.ref]);

      assert.equal((await call("GET", "/v1/staff/events",
        { session: administrator.session })).status, 403);
    });

    it("blocks the next door request, through the real revoke route", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const operator = await person();
      const grants = await grantDoorRole(administrator, eventId, operator, "SCANNER_OPERATOR");

      assert.equal((await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { doorRef: operator.doorRef })).status, 200);

      const grant = grants.find((g) => g.staffRef === operator.doorRef && !g.revokedAt);
      assert.ok(grant, "the grant just made must be listed");
      const revoked = await call("POST",
        `/v1/staff/events/${eventId}/staff-grants/${grant.id}/revoke`,
        { session: administrator.session });
      assert.equal(revoked.status, 200, JSON.stringify(revoked.body));

      // ONLINE requests stop immediately. This says nothing about a phone that
      // is offline — see the offline section below.
      assert.equal((await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { doorRef: operator.doorRef })).status, 403);
    });

    it("is a timestamp on both sides, never a delete", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const operator = await person();
      const grants = await grantDoorRole(administrator, eventId, operator, "SCANNER_OPERATOR");
      const grant = grants.find((g) => g.staffRef === operator.doorRef && !g.revokedAt);
      await call("POST", `/v1/staff/events/${eventId}/staff-grants/${grant.id}/revoke`,
        { session: administrator.session });

      const door = await pool.query(
        `select revoked_at, revoked_by from ticketing.event_staff_grants where id = $1`, [grant.id]);
      assert.equal(door.rowCount, 1, "the row survives revocation");
      assert.ok(door.rows[0].revoked_at !== null);
      assert.equal(door.rows[0].revoked_by, administrator.ref,
        "and records WHICH administrator revoked it");
    });

    it("leaves an administrator who was never granted a door role still refused", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      assert.equal((await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { doorRef: administrator.doorRef })).status, 403);
    });
  });

  /* ── 5. The offline model is untouched ────────────────────────────────── */

  describe("the offline pack and handover are unchanged", () => {
    it("still prepares a pack and hands over, with administration in the tree", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const manager = await person();
      await grantDoorRole(administrator, eventId, manager, "EVENT_MANAGER");

      const device = await call("POST", `/v1/event-staff/events/${eventId}/devices`,
        { body: { label: "Door phone" }, doorRef: manager.doorRef });
      assert.equal(device.status, 201, JSON.stringify(device.body));
      assert.ok(device.body.deviceSecret, "the secret is returned once, at registration");

      const activated = await call("POST",
        `/v1/event-staff/events/${eventId}/devices/${device.body.deviceId}/activate`,
        { doorRef: manager.doorRef });
      assert.equal(activated.status, 200, JSON.stringify(activated.body));
      assert.ok(activated.body.authorityEpoch >= 1, "activation assigns an authority epoch");

      // The device's own authority is its ROW, not a staff grant: it
      // authenticates with its own credential on a different scheme entirely.
      const overview = await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { doorRef: manager.doorRef });
      assert.equal(overview.status, 200);
      assert.equal(overview.body.devices.filter((d) => d.status === "ACTIVE").length, 1,
        "one active device per event, unchanged");
    });

    it("does NOT claim a revoked grant reaches a phone that is offline", async () => {
      // THE POINT OF THIS TEST IS WHAT IT REFUSES TO ASSERT.
      //
      // Revoking a staff grant stops that PERSON'S online requests on the very
      // next one — proved above. It does not, and cannot, reach a phone that is
      // already holding a downloaded pack: the pack is valid offline by design,
      // the device authenticates as itself rather than as a person, and no
      // network call happens for it to be refused on.
      //
      // Turning a revocation into an admission change is NOT an approved
      // policy. `docs/DECISIONS.md` records O1/O2/O3 — which include
      // "post-pack revocation coordination" — as "Explicit operating-policy
      // approval remains PENDING", and the document that supersedes those
      // drafts, `events-scanner-operating-policies.md`, contains no
      // queued-revocation rule in its CONFIRMED section: §2.5 records only that
      // the manual admission procedure "will be resolved before live use".
      //
      // So what the code does is settled and what staff should do is not. This
      // test pins the first and must not be read as evidence of the second.
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const manager = await person();
      const grants = await grantDoorRole(administrator, eventId, manager, "EVENT_MANAGER");

      const device = await call("POST", `/v1/event-staff/events/${eventId}/devices`,
        { body: { label: "Door phone" }, doorRef: manager.doorRef });
      assert.equal(device.status, 201, JSON.stringify(device.body));
      await call("POST", `/v1/event-staff/events/${eventId}/devices/${device.body.deviceId}/activate`,
        { doorRef: manager.doorRef });

      const grant = grants.find((g) => g.staffRef === manager.doorRef && !g.revokedAt);
      await call("POST", `/v1/staff/events/${eventId}/staff-grants/${grant.id}/revoke`,
        { session: administrator.session });

      // The person is out, online.
      assert.equal((await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { doorRef: manager.doorRef })).status, 403);

      // The DEVICE is still ACTIVE and still holds its authority. That is the
      // honest state of the world, and the staff screen must keep saying so.
      const { rows } = await pool.query(
        `select status, authority_epoch from ticketing.scanner_devices where id = $1`,
        [device.body.deviceId]);
      assert.equal(rows[0].status, "ACTIVE",
        "revoking a person's grant does not retire their device");
      assert.ok(rows[0].authority_epoch !== null);
    });
  });

  /* ── The production door authority still does not exist ───────────────── */

  it("refuses at the door when there is no way to resolve a session", async () => {
    // UPDATED BY THE DOOR-IDENTITY INCREMENT, deliberately. This assertion used
    // to read "still refuses every production event-staff request", because the
    // production authorizer refused unconditionally and named the identity
    // bridge as its missing dependency. That dependency now exists and is
    // consumed, so the blanket refusal is gone on purpose.
    //
    // What remains — and what this now pins — is the part that still has to
    // hold: a service with NO way to establish who is asking refuses outright
    // rather than shrugging.
    await assert.rejects(
      createProductionEventStaffAuthorizer().authorize({ authorization: "Bearer anything" }),
      (e) => e instanceof AuthorizationError && /without a way to resolve/.test(e.message));
  });
});
