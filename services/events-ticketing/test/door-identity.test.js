// Individual identity for event staff and scanner preparation.
//
// ── WHAT CHANGED, AND WHAT DID NOT ─────────────────────────────────────────
// Door staff used to be a reference in a header, behind a flag, with production
// refusing outright. They are now the SAME verified individuals that customers
// and administrators are: one interface, `rewards.resolveMember({ memberToken })`,
// returning `accqui:<member id>`.
//
// Nothing else moved. The grant is still per-event, still
// `ticketing.event_staff_grants`, still read live on every request by
// `requireRole`. No role table was added, no permission widened, and a device
// still authenticates as itself on its own scheme.
//
// SKIPS when TEST_DATABASE_URL is unset, and a skip is reported as a skip.
//
// ── SIMULATED, AND NEVER TO BE REPORTED OTHERWISE ──────────────────────────
// The identity provider. The Rewards adapter here is a stand-in that answers
// "this token belongs to this member" the way the real service does, refusals
// included. REAL: the grant table and its constraints, the authorization code
// path, the audit rows, the device credential check and the restricted role.
// Nothing here shows a hosted token verifying anywhere.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  createRewardsEventStaffAuthorizer, createDevelopmentEventStaffAuthorizer,
  createProductionEventStaffAuthorizer, createRewardsStaffAuthorizer,
  resolveEventStaffAuthorizer, AuthorizationError, AuthenticationError, IdentityUnavailableError,
} from "../src/authorization.js";
import { EVENTS_ADMIN } from "../src/administration.js";
import { createApp } from "../src/api.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const memberRef = () => `accqui:${randomUUID()}`;

const refused = (code, name = "RewardsRefusedError") =>
  ({ throws: Object.assign(new Error(code), { name, code }) });

function rewardsStub(sessions) {
  return {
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
      if (answer.throws) throw answer.throws;
      return { memberRef: answer.memberRef ?? answer };
    },
  };
}

/* ── The seam, with no database ─────────────────────────────────────────── */

describe("the door identity seam", () => {
  it("no longer refuses every production request by default", async () => {
    // The blanket refusal named a dependency that now exists. A service WITH a
    // way to resolve a session gets the real authorizer, in production too.
    const sessions = new Map([["t", memberRef()]]);
    assert.equal(
      resolveEventStaffAuthorizer({ NODE_ENV: "production" }, { rewards: rewardsStub(sessions) }).kind,
      "rewards");
  });

  it("still refuses outright when there is no way to establish who is asking", async () => {
    assert.equal(resolveEventStaffAuthorizer({ NODE_ENV: "production" }, {}).kind, "production");
    await assert.rejects(
      createProductionEventStaffAuthorizer().authorize({ authorization: "Bearer x" }),
      (e) => e instanceof AuthorizationError);
  });

  it("prefers real identity over the development header when both are configured", () => {
    const sessions = new Map();
    assert.equal(resolveEventStaffAuthorizer({
      NODE_ENV: "development", EVENTS_DEV_EVENT_STAFF_AUTH: "true",
      EVENTS_EVENT_STAFF_AUTH: "rewards",
    }, { rewards: rewardsStub(sessions) }).kind, "rewards");
  });

  it("never resolves to the development authorizer in production", () => {
    const env = { NODE_ENV: "production", EVENTS_DEV_EVENT_STAFF_AUTH: "true" };
    assert.equal(resolveEventStaffAuthorizer(env, {}).kind, "production");
    assert.throws(() => createDevelopmentEventStaffAuthorizer(env),
      /never be constructed in production/);
  });

  it("treats anything but the exact flag as off", () => {
    for (const value of ["TRUE", "1", "yes", " true", "", "false", undefined]) {
      assert.equal(
        resolveEventStaffAuthorizer({ NODE_ENV: "test", EVENTS_DEV_EVENT_STAFF_AUTH: value }, {}).kind,
        "production", JSON.stringify(value));
    }
  });

  describe("tells apart the ways a door sign-in can fail", () => {
    for (const [label, answer, type, status] of [
      ["an unknown session", refused("customer_session_invalid"), AuthenticationError, 401],
      ["no session at all", refused("customer_session_required"), AuthenticationError, 401],
      ["a refusal that is not about the session", refused("nope"), IdentityUnavailableError, 503],
      ["an expired session", refused("customer_session_expired"), AuthenticationError, 401],
      ["a suspended account", refused("account_unavailable"), AuthorizationError, 403],
      ["an identity with no membership", refused("account_setup_required"), AuthorizationError, 403],
      ["an unreachable identity authority",
        { throws: Object.assign(new Error("down"), { name: "RewardsUnavailableError" }) },
        IdentityUnavailableError, 503],
    ]) {
      it(label, async () => {
        const authorizer = createRewardsEventStaffAuthorizer(
          rewardsStub(new Map([["t", answer]])));
        await assert.rejects(authorizer.authorize({ authorization: "Bearer t" }),
          (e) => e instanceof type && e.httpStatus === status);
      });
    }
  });

  it("returns the person as EVENT_STAFF, and carries no token", async () => {
    const ref = memberRef();
    const actor = await createRewardsEventStaffAuthorizer(rewardsStub(new Map([["t", ref]])))
      .authorize({ authorization: "Bearer t" });
    // The KIND is what the audit trail records, so a door action is never
    // confused with an administration one even though the person is the same.
    assert.deepEqual(actor, { kind: "EVENT_STAFF", ref, source: "rewards-verified" });
  });

  it("refuses a verified answer that is not a member reference", async () => {
    for (const bad of [null, "", "dev:event-manager", "supabase:0d5f"]) {
      const authorizer = createRewardsEventStaffAuthorizer(
        rewardsStub(new Map([["t", { memberRef: bad }]])));
      await assert.rejects(authorizer.authorize({ authorization: "Bearer t" }),
        (e) => e instanceof IdentityUnavailableError, JSON.stringify(bad));
    }
  });
});

/* ── Against the database and over HTTP ─────────────────────────────────── */

describe("door identity end to end",
  { skip: DATABASE_URL ? false : "TEST_DATABASE_URL is not set" }, () => {
  let pool;
  before(() => { pool = new pg.Pool({ connectionString: DATABASE_URL, max: 8 }); });
  after(async () => { await pool.end(); });

  const sessions = new Map();
  const rewards = rewardsStub(sessions);

  function app() {
    return createApp({
      pool,
      authorizer: createRewardsStaffAuthorizer(rewards),
      eventStaffAuthorizer: createRewardsEventStaffAuthorizer(rewards),
      scanningTiming: {
        kind: "development", checkoutWindowSeconds: 60,
        earliestPreparationSecondsBeforeStart: 30 * 24 * 3600,
        packGraceAfterEndSeconds: 2 * 3600,
      },
      env: { NODE_ENV: "test" },
    });
  }

  async function call(method, path, { body, session } = {}) {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
    const req = Object.assign(
      (async function* () { yield* chunks; })(),
      { method, url: path, headers: {
        ...(session ? { authorization: `Bearer ${session}` } : {}) } },
    );
    let status; let payload = "";
    const res = { writeHead(s) { status = s; return res; }, end(b) { payload = b ?? ""; }, destroy() {} };
    await app()(req, res);
    return { status, body: payload ? JSON.parse(payload) : null };
  }

  /** A person, signed in. Optionally an events administrator. */
  async function person({ administers = false } = {}) {
    const ref = memberRef();
    const session = randomUUID();
    sessions.set(session, ref);
    if (administers) {
      await pool.query(
        `insert into ticketing.administration_grants (member_ref, role, granted_by)
         values ($1,$2,'test:bootstrap')`, [ref, EVENTS_ADMIN]);
    }
    return { ref, session };
  }

  const draft = () => ({
    title: `Door ${randomUUID().slice(0, 8)}`, description: "A test event.",
    venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
    startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
    timezone: "Europe/London", entryConditions: [], regularPence: 1200,
    minimumPence: 1000, allocation: 50,
  });

  async function publishedEvent(administrator) {
    const created = await call("POST", "/v1/staff/events",
      { body: draft(), session: administrator.session });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const published = await call("POST", `/v1/staff/events/${created.body.id}/transitions`,
      { body: { to: "PUBLISHED" }, session: administrator.session });
    assert.equal(published.status, 200, JSON.stringify(published.body));
    return created.body.id;
  }

  async function grantDoorRole(administrator, eventId, who, role) {
    const granted = await call("POST", `/v1/staff/events/${eventId}/staff-grants`,
      { body: { staffRef: who.ref, role }, session: administrator.session });
    assert.equal(granted.status, 200, JSON.stringify(granted.body));
    return granted.body.items;
  }

  /* ── Signing in ─────────────────────────────────────────────────────── */

  describe("signing in at the door", () => {
    it("names the individual, verified through the same interface as everyone else", async () => {
      const manager = await person();
      const r = await call("GET", "/v1/event-staff/me", { session: manager.session });
      assert.equal(r.status, 200);
      assert.equal(r.body.actor.ref, manager.ref);
      assert.equal(r.body.actor.source, "rewards-verified");
    });

    it("refuses a missing or malformed credential", async () => {
      assert.equal((await call("GET", "/v1/event-staff/me")).status, 401);
      assert.equal((await call("GET", "/v1/event-staff/me", { session: "not-a-session" })).status, 401);
    });

    it("refuses an expired session as 401, so the person signs in again", async () => {
      const token = randomUUID();
      sessions.set(token, refused("customer_session_expired"));
      const r = await call("GET", "/v1/event-staff/me", { session: token });
      assert.equal(r.status, 401);
      assert.match(r.body.message, /sign in again/i);
    });

    it("answers 503 — not a refusal — when the identity authority is unreachable", async () => {
      const token = randomUUID();
      sessions.set(token, {
        throws: Object.assign(new Error("down"), { name: "RewardsUnavailableError" }) });
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      for (const path of ["/v1/event-staff/me", `/v1/event-staff/events/${eventId}/scanning`]) {
        const r = await call("GET", path, { session: token });
        assert.equal(r.status, 503, path);
        assert.equal(r.body.code, "identity_unavailable");
        assert.equal(r.body.retryable, true);
      }
    });

    it("signing in confers no role by itself", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const nobody = await person();
      assert.equal((await call("GET", "/v1/event-staff/me",
        { session: nobody.session })).status, 200, "they are who they say they are");
      assert.equal((await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { session: nobody.session })).status, 403, "and that is not a role");
      const list = await call("GET", "/v1/event-staff/events", { session: nobody.session });
      assert.equal(list.status, 200);
      assert.deepEqual(list.body.items, [], "no events, rather than everybody's");
    });
  });

  /* ── Wrong event ────────────────────────────────────────────────────── */

  describe("an operator granted event A", () => {
    it("cannot prepare or access event B, as a verified individual", async () => {
      const administrator = await person({ administers: true });
      const eventA = await publishedEvent(administrator);
      const eventB = await publishedEvent(administrator);
      const manager = await person();
      await grantDoorRole(administrator, eventA, manager, "EVENT_MANAGER");

      assert.equal((await call("GET", `/v1/event-staff/events/${eventA}/scanning`,
        { session: manager.session })).status, 200);

      for (const [method, path, body] of [
        ["GET", `/v1/event-staff/events/${eventB}/scanning`],
        ["POST", `/v1/event-staff/events/${eventB}/devices`, { label: "Phone" }],
        ["POST", `/v1/event-staff/events/${eventB}/packs`],
        ["POST", `/v1/event-staff/events/${eventB}/close-sales`],
      ]) {
        const r = await call(method, path, { body, session: manager.session });
        assert.equal(r.status, 403, `${method} ${path} must be refused`);
      }

      const list = await call("GET", "/v1/event-staff/events", { session: manager.session });
      assert.deepEqual(list.body.items.map((e) => e.id), [eventA]);
    });

    it("has the wrong-event refusal recorded against them by name", async () => {
      const administrator = await person({ administers: true });
      const eventA = await publishedEvent(administrator);
      const eventB = await publishedEvent(administrator);
      const manager = await person();
      await grantDoorRole(administrator, eventA, manager, "EVENT_MANAGER");
      await call("POST", `/v1/event-staff/events/${eventB}/packs`, { session: manager.session });

      const { rows } = await pool.query(
        `select actor_kind, outcome from ticketing.audit_events
          where actor_ref = $1 and resource_ref = $2 and outcome = 'DENIED'`,
        [manager.ref, eventB]);
      assert.ok(rows.length >= 1, "the refusal names the person and the event");
      assert.equal(rows[0].actor_kind, "EVENT_STAFF");
    });
  });

  /* ── Missing and revoked grants ─────────────────────────────────────── */

  describe("a missing or revoked grant", () => {
    it("blocks the next online request, through the real revoke route", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const manager = await person();
      const grants = await grantDoorRole(administrator, eventId, manager, "EVENT_MANAGER");

      assert.equal((await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { session: manager.session })).status, 200);

      const grant = grants.find((g) => g.staffRef === manager.ref && !g.revokedAt);
      assert.equal((await call("POST",
        `/v1/staff/events/${eventId}/staff-grants/${grant.id}/revoke`,
        { session: administrator.session })).status, 200);

      // Immediately, on the same app: the check is a live read, not a cache.
      assert.equal((await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { session: manager.session })).status, 403);
      assert.equal((await call("POST", `/v1/event-staff/events/${eventId}/packs`,
        { session: manager.session })).status, 403);
    });

    it("keeps the row, recording which administrator revoked it", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const manager = await person();
      const grants = await grantDoorRole(administrator, eventId, manager, "EVENT_MANAGER");
      const grant = grants.find((g) => g.staffRef === manager.ref && !g.revokedAt);
      await call("POST", `/v1/staff/events/${eventId}/staff-grants/${grant.id}/revoke`,
        { session: administrator.session });

      const { rows } = await pool.query(
        `select revoked_at, revoked_by from ticketing.event_staff_grants where id = $1`, [grant.id]);
      assert.equal(rows.length, 1, "revocation is a timestamp, never a delete");
      assert.ok(rows[0].revoked_at !== null);
      assert.equal(rows[0].revoked_by, administrator.ref);
    });
  });

  /* ── Scanner preparation, by a verified individual ──────────────────── */

  describe("scanner preparation", () => {
    it("registers, activates and prepares a pack, recorded against the person", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const manager = await person();
      await grantDoorRole(administrator, eventId, manager, "EVENT_MANAGER");

      const device = await call("POST", `/v1/event-staff/events/${eventId}/devices`,
        { body: { label: "Door phone" }, session: manager.session });
      assert.equal(device.status, 201, JSON.stringify(device.body));
      assert.ok(device.body.deviceSecret, "the secret is returned once");

      const activated = await call("POST",
        `/v1/event-staff/events/${eventId}/devices/${device.body.deviceId}/activate`,
        { session: manager.session });
      assert.equal(activated.status, 200, JSON.stringify(activated.body));
      assert.ok(activated.body.authorityEpoch >= 1);

      // WHO enrolled the phone is now a person, not a configured string.
      const { rows } = await pool.query(
        `select registered_by, activated_by from ticketing.scanner_devices where id = $1`,
        [device.body.deviceId]);
      assert.equal(rows[0].registered_by, manager.ref);
      assert.equal(rows[0].activated_by, manager.ref);
    });

    it("keeps the DEVICE credential separate from the staff session", async () => {
      // A device authenticates as itself, on its own scheme, against a stored
      // hash. That is what lets it work offline, and it is why a staff session
      // is neither necessary nor sufficient for it.
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const manager = await person();
      await grantDoorRole(administrator, eventId, manager, "EVENT_MANAGER");
      const device = await call("POST", `/v1/event-staff/events/${eventId}/devices`,
        { body: { label: "Door phone" }, session: manager.session });
      await call("POST", `/v1/event-staff/events/${eventId}/devices/${device.body.deviceId}/activate`,
        { session: manager.session });

      // The manager's session does NOT open a device route.
      const asPerson = await call("GET", "/v1/scanner/device", { session: manager.session });
      assert.equal(asPerson.status, 401,
        "a person's session is not a device credential");

      // The device's own credential does.
      const asDevice = await (async () => {
        const req = Object.assign((async function* () {})(), {
          method: "GET", url: "/v1/scanner/device",
          headers: { authorization: `Scanner ${device.body.deviceId}.${device.body.deviceSecret}` },
        });
        let status; let payload = "";
        const res = { writeHead(s) { status = s; return res; }, end(b) { payload = b ?? ""; }, destroy() {} };
        await app()(req, res);
        return { status, body: payload ? JSON.parse(payload) : null };
      })();
      assert.equal(asDevice.status, 200, JSON.stringify(asDevice.body));
      assert.equal(asDevice.body.event.id, eventId);
      assert.equal(asDevice.body.device.status, "ACTIVE");
    });

    it("leaves an activated device alone when the person's grant is revoked", async () => {
      // NOT a policy claim. Revoking a grant stops that PERSON'S online
      // requests, immediately. It does not retire their device, and it cannot
      // reach a phone that is already offline holding a pack.
      //
      // What staff should DO about that is an operational decision, and it is
      // NOT approved: docs/DECISIONS.md records O1/O2/O3 — which include
      // "post-pack revocation coordination" — as "Explicit operating-policy
      // approval remains PENDING", and the document that supersedes those
      // drafts has no queued-revocation rule among its confirmed ones.
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const manager = await person();
      const grants = await grantDoorRole(administrator, eventId, manager, "EVENT_MANAGER");
      const device = await call("POST", `/v1/event-staff/events/${eventId}/devices`,
        { body: { label: "Door phone" }, session: manager.session });
      await call("POST", `/v1/event-staff/events/${eventId}/devices/${device.body.deviceId}/activate`,
        { session: manager.session });

      const grant = grants.find((g) => g.staffRef === manager.ref && !g.revokedAt);
      await call("POST", `/v1/staff/events/${eventId}/staff-grants/${grant.id}/revoke`,
        { session: administrator.session });

      assert.equal((await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { session: manager.session })).status, 403, "the person is out, online");

      const { rows } = await pool.query(
        `select status, authority_epoch from ticketing.scanner_devices where id = $1`,
        [device.body.deviceId]);
      assert.equal(rows[0].status, "ACTIVE");
      assert.ok(rows[0].authority_epoch !== null);

      // And the device's OWN credential still works, because its authority is
      // its enrolment and not anybody's session.
      const asDevice = await (async () => {
        const req = Object.assign((async function* () {})(), {
          method: "GET", url: "/v1/scanner/device",
          headers: { authorization: `Scanner ${device.body.deviceId}.${device.body.deviceSecret}` },
        });
        let status; const res = { writeHead(s) { status = s; return res; }, end() {}, destroy() {} };
        await app()(req, res);
        return status;
      })();
      assert.equal(asDevice, 200);
    });
  });

  /* ── The separation from administration is untouched ────────────────── */

  describe("administration and door authority remain separate", () => {
    it("an administrator still cannot work a door without a grant", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      // Now that BOTH seams take the same credential, this is the sharpest form
      // of the question: one session, two authorities, and the door still says no.
      assert.equal((await call("GET", `/v1/staff/events/${eventId}`,
        { session: administrator.session })).status, 200);
      assert.equal((await call("GET", `/v1/event-staff/events/${eventId}/scanning`,
        { session: administrator.session })).status, 403);
      assert.equal((await call("POST", `/v1/event-staff/events/${eventId}/packs`,
        { session: administrator.session })).status, 403);
    });

    it("a door manager still cannot administer", async () => {
      const administrator = await person({ administers: true });
      const eventId = await publishedEvent(administrator);
      const manager = await person();
      await grantDoorRole(administrator, eventId, manager, "EVENT_MANAGER");

      assert.equal((await call("POST", `/v1/event-staff/events/${eventId}/devices`,
        { body: { label: "Door phone" }, session: manager.session })).status, 201,
      "the door role works");
      for (const [method, path] of [
        ["GET", "/v1/staff/events"],
        ["GET", "/v1/staff/administration"],
        ["GET", `/v1/staff/events/${eventId}/staff-grants`],
      ]) {
        assert.equal((await call(method, path, { session: manager.session })).status, 403,
          `${method} ${path}`);
      }
    });
  });
});
