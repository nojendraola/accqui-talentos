// Individual staff authentication and authorization, against a REAL PostgreSQL
// database and over the real HTTP surface.
//
// ── THE TWO QUESTIONS, AND WHY BOTH ARE TESTED SEPARATELY ──────────────────
// Signing in says WHO somebody is. A grant says WHAT they may do. The failure
// this file exists to prevent is the two being collapsed — an ordinary customer
// who can sign in becoming an administrator, or a revoked administrator keeping
// their powers until something expires.
//
// SKIPS when TEST_DATABASE_URL is unset, and a skip is reported as a skip.
//
// ── SIMULATED, AND NEVER TO BE REPORTED OTHERWISE ──────────────────────────
// The identity provider. The Rewards adapter here is a stand-in that answers
// "this token belongs to this member" the way the real service does, including
// its refusals. What is REAL: the grant table and its constraints, the
// authorization code path, the audit rows, and the restricted database role.
// Nothing here shows that a hosted Supabase or Identity Platform token verifies
// anywhere — that belongs to a staging run, which has not happened.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  createDevelopmentAuthorizer, createProductionAuthorizer, createRewardsStaffAuthorizer,
  resolveAuthorizer, AuthorizationError, AuthenticationError, IdentityUnavailableError,
} from "../src/authorization.js";
import { AdministrationGrants, EVENTS_ADMIN } from "../src/administration.js";
import { createApp } from "../src/api.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

const memberRef = () => `accqui:${randomUUID()}`;

/** A Rewards stand-in: a token table, and the refusals the real one makes. */
function rewardsStub(sessions = new Map()) {
  return {
    kind: "stub",
    sessions,
    async resolveMember({ memberToken }) {
      const answer = sessions.get(memberToken);
      if (!answer) {
        // The real contract: a missing token is refused by the adapter as
        // `customer_session_required`; an unknown one by Rewards as 401
        // `customer_session_invalid`. A refusal with no code is 503, not 401.
        throw Object.assign(new Error("Not a valid session"), {
          name: "RewardsRefusedError", code: memberToken ? "customer_session_invalid" : "customer_session_required",
        });
      }
      if (answer.throws) throw answer.throws;
      return { memberRef: answer.memberRef };
    },
  };
}

const refused = (code, name = "RewardsRefusedError") =>
  ({ throws: Object.assign(new Error(code), { name, code }) });

/* ── Pure: the seam, with no database ───────────────────────────────────── */

describe("the staff identity seam", () => {
  it("refuses outright when there is no way to establish who the caller is", async () => {
    await assert.rejects(
      createProductionAuthorizer().authorize({ authorization: "Bearer anything" }),
      (e) => e instanceof AuthorizationError);
  });

  it("cannot be built from a Rewards adapter that cannot resolve a session", () => {
    assert.throws(() => createRewardsStaffAuthorizer({}), /resolve a member session/);
    assert.throws(() => createRewardsStaffAuthorizer(null), /resolve a member session/);
  });

  it("prefers real identity over the shared development token when both are configured", () => {
    // A machine told to use real identity must not silently fall back to a
    // shared token because somebody left a flag set.
    const env = {
      NODE_ENV: "development", EVENTS_DEV_STAFF_AUTH: "true",
      EVENTS_DEV_STAFF_TOKEN: "t".repeat(40), EVENTS_STAFF_AUTH: "rewards",
    };
    assert.equal(resolveAuthorizer(env, { rewards: rewardsStub() }).kind, "rewards");
  });

  it("never resolves to the development authorizer in production", () => {
    const env = {
      NODE_ENV: "production", EVENTS_DEV_STAFF_AUTH: "true",
      EVENTS_DEV_STAFF_TOKEN: "t".repeat(40),
    };
    assert.equal(resolveAuthorizer(env, { rewards: rewardsStub() }).kind, "rewards");
    assert.equal(resolveAuthorizer(env, {}).kind, "production");
    assert.throws(() => createDevelopmentAuthorizer(env), /never be constructed in production/);
  });

  it("keeps the development token behind all three of its conditions", () => {
    for (const value of ["TRUE", "1", "yes", " true", "", "false", undefined]) {
      assert.equal(
        resolveAuthorizer({ NODE_ENV: "test", EVENTS_DEV_STAFF_AUTH: value }, {}).kind,
        "production", JSON.stringify(value));
    }
  });

  describe("tells apart the ways a sign-in can fail", () => {
    const cases = [
      // Rewards' own verdict on a session it does not recognise. Only a SESSION
      // verdict may ask somebody to sign in again.
      ["an unknown session", refused("customer_session_invalid"), AuthenticationError, 401],
      ["no session at all", refused("customer_session_required"), AuthenticationError, 401],
      // A refusal code Rewards never sends (a missing route, a drifted
      // contract) is not a verdict on the person: 503, never a sign-out loop.
      ["a refusal that is not about the session", refused("not_a_session"), IdentityUnavailableError, 503],
      ["an expired session", refused("customer_session_expired"), AuthenticationError, 401],
      ["a suspended account", refused("account_unavailable"), AuthorizationError, 403],
      ["an identity with no Accqui membership", refused("account_setup_required"), AuthorizationError, 403],
      ["an identity authority that could not be reached",
        { throws: Object.assign(new Error("down"), { name: "RewardsUnavailableError" }) },
        IdentityUnavailableError, 503],
      ["an unexpected failure",
        { throws: new Error("something else entirely") }, IdentityUnavailableError, 503],
    ];
    for (const [label, answer, type, status] of cases) {
      it(label, async () => {
        const sessions = new Map([["token", answer]]);
        const authorizer = createRewardsStaffAuthorizer(rewardsStub(sessions));
        await assert.rejects(authorizer.authorize({ authorization: "Bearer token" }),
          (e) => e instanceof type && e.httpStatus === status);
      });
    }

    it("and never answers an outage with a refusal", async () => {
      // "You do not have access" during somebody else's outage sends an
      // administrator to look for the wrong problem, and at scale signs
      // everybody out at once.
      const sessions = new Map([["token",
        { throws: Object.assign(new Error("down"), { name: "RewardsUnavailableError" }) }]]);
      const authorizer = createRewardsStaffAuthorizer(rewardsStub(sessions));
      await assert.rejects(authorizer.authorize({ authorization: "Bearer token" }),
        (e) => !(e instanceof AuthorizationError) && e.httpStatus === 503);
    });
  });

  it("refuses an answer that is verified but is not a member reference", async () => {
    for (const bad of [null, undefined, "", "not-a-ref", "supabase:0d5f", "dev:local-operator"]) {
      const sessions = new Map([["token", { memberRef: bad }]]);
      const authorizer = createRewardsStaffAuthorizer(rewardsStub(sessions));
      await assert.rejects(authorizer.authorize({ authorization: "Bearer token" }),
        (e) => e instanceof IdentityUnavailableError, JSON.stringify(bad));
    }
  });

  it("returns the person, not the token", async () => {
    const ref = memberRef();
    const sessions = new Map([["token", { memberRef: ref }]]);
    const actor = await createRewardsStaffAuthorizer(rewardsStub(sessions))
      .authorize({ authorization: "Bearer token" });
    assert.deepEqual(actor, { kind: "STAFF", ref, scope: "accqui", source: "rewards-verified" });
    assert.ok(!("token" in actor), "a staff principal has no use for the token and must not carry it");
  });
});

/* ── Against the database and over HTTP ─────────────────────────────────── */

describe("staff authorization", { skip: DATABASE_URL ? false : "TEST_DATABASE_URL is not set" }, () => {
  let pool;
  before(() => { pool = new pg.Pool({ connectionString: DATABASE_URL, max: 6 }); });
  after(async () => { await pool.end(); });

  const sessions = new Map();
  const rewards = rewardsStub(sessions);

  /** Sign somebody in, and optionally grant them administration. */
  async function person({ granted = false, token = randomUUID() } = {}) {
    const ref = memberRef();
    sessions.set(token, { memberRef: ref });
    if (granted) {
      await pool.query(
        `insert into ticketing.administration_grants (member_ref, role, granted_by)
         values ($1,$2,'test:bootstrap')`, [ref, EVENTS_ADMIN]);
    }
    return { ref, token, auth: token };
  }

  async function call(app, method, path, { body, auth } = {}) {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
    const req = Object.assign(
      (async function* () { yield* chunks; })(),
      { method, url: path, headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}) } },
    );
    let status; let payload = "";
    const res = { writeHead(s) { status = s; return res; }, end(b) { payload = b ?? ""; }, destroy() {} };
    await app(req, res);
    return { status, body: payload ? JSON.parse(payload) : null };
  }

  const app = () => createApp({
    pool, authorizer: createRewardsStaffAuthorizer(rewards), env: { NODE_ENV: "test" },
  });

  const draft = (overrides = {}) => ({
    title: "Identity Test Event", description: "A test event.",
    venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
    startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
    timezone: "Europe/London", entryConditions: [], regularPence: 1200,
    minimumPence: 1000, allocation: 100, ...overrides,
  });

  /** Every privileged operation, so a new route cannot quietly miss the check. */
  const PRIVILEGED = (eventId) => [
    ["GET", "/v1/staff/events"],
    ["POST", "/v1/staff/events", draft()],
    ["GET", `/v1/staff/events/${eventId}`],
    ["PATCH", `/v1/staff/events/${eventId}`, { title: "Renamed", expectedVersion: 1 }],
    ["POST", `/v1/staff/events/${eventId}/allocation`, { allocation: 5 }],
    ["POST", `/v1/staff/events/${eventId}/transitions`, { to: "PUBLISHED", expectedVersion: 1 }],
    ["GET", `/v1/staff/events/${eventId}/audit`],
    ["GET", "/v1/staff/administration"],
    ["POST", `/v1/staff/tickets/${randomUUID()}/entry-revocation`, { note: "Refunded by email" }],
  ];

  describe("an authorized staff member", () => {
    it("is admitted, and is recorded individually in the audit trail", async () => {
      const staff = await person({ granted: true });
      const created = await call(app(), "POST", "/v1/staff/events",
        { body: draft({ title: "By a real person" }), auth: staff.auth });
      assert.equal(created.status, 201, JSON.stringify(created.body));

      const { rows } = await pool.query(
        `select actor_kind, actor_ref from ticketing.audit_events
          where resource_ref = $1 and action = 'event.create'`, [created.body.id]);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].actor_kind, "STAFF");
      // THE POINT OF THE INCREMENT: a person, not a shared token.
      assert.equal(rows[0].actor_ref, staff.ref);
    });

    it("sees who they are and who else holds access", async () => {
      const staff = await person({ granted: true });
      const r = await call(app(), "GET", "/v1/staff/administration", { auth: staff.auth });
      assert.equal(r.status, 200);
      assert.equal(r.body.actor.ref, staff.ref);
      assert.equal(r.body.actor.source, "rewards-verified");
      assert.ok(r.body.grants.some((g) => g.memberRef === staff.ref && g.role === EVENTS_ADMIN));
      assert.ok(r.body.grants.every((g) => g.revokedAt === null), "only active grants are listed");
    });
  });

  describe("an ordinary customer", () => {
    it("can sign in and still cannot administer anything", async () => {
      // The failure this whole file exists to prevent.
      const customer = await person({ granted: false });
      const a = app();
      const event = await call(a, "POST", "/v1/staff/events",
        { body: draft(), auth: (await person({ granted: true })).auth });
      assert.equal(event.status, 201);

      for (const [method, path, body] of PRIVILEGED(event.body.id)) {
        const r = await call(a, method, path, { body, auth: customer.auth });
        assert.equal(r.status, 403, `${method} ${path} must be refused`);
        assert.match(r.body.message, /do not have access/);
      }
    });

    it("has the refusal recorded against them by name", async () => {
      const customer = await person({ granted: false });
      await call(app(), "GET", "/v1/staff/events", { auth: customer.auth });
      const { rows } = await pool.query(
        `select action, outcome, reason from ticketing.audit_events
          where actor_ref = $1 and outcome = 'DENIED'`, [customer.ref]);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].action, "event.list");
      assert.match(rows[0].reason, /no active Events administration grant/);
    });
  });

  describe("a missing or revoked grant", () => {
    it("refuses somebody who never had one", async () => {
      const nobody = await person({ granted: false });
      assert.equal((await call(app(), "GET", "/v1/staff/events", { auth: nobody.auth })).status, 403);
    });

    it("refuses on the very next request after revocation", async () => {
      // A cached decision would leave a revoked administrator with their powers
      // until it expired — which is exactly the moment the revocation was for.
      const staff = await person({ granted: true });
      const a = app();
      assert.equal((await call(a, "GET", "/v1/staff/events", { auth: staff.auth })).status, 200);

      await pool.query(
        `update ticketing.administration_grants
            set revoked_by = 'test:revoker', revoked_at = now()
          where member_ref = $1 and revoked_at is null`, [staff.ref]);

      assert.equal((await call(a, "GET", "/v1/staff/events", { auth: staff.auth })).status, 403,
        "the same app instance must refuse immediately");
    });

    it("keeps the revoked row, and lets the same person be granted again", async () => {
      const staff = await person({ granted: true });
      await pool.query(
        `update ticketing.administration_grants set revoked_by = 'test:revoker', revoked_at = now()
          where member_ref = $1 and revoked_at is null`, [staff.ref]);
      await pool.query(
        `insert into ticketing.administration_grants (member_ref, role, granted_by)
         values ($1,$2,'test:again')`, [staff.ref, EVENTS_ADMIN]);

      const { rows } = await pool.query(
        `select revoked_at from ticketing.administration_grants where member_ref = $1
          order by granted_at`, [staff.ref]);
      assert.equal(rows.length, 2, "revocation is a timestamp, never a delete");
      assert.ok(rows.some((r) => r.revoked_at !== null));
      assert.equal((await call(app(), "GET", "/v1/staff/events", { auth: staff.auth })).status, 200);
    });

    it("refuses a second active grant for the same person and role", async () => {
      const staff = await person({ granted: true });
      await assert.rejects(pool.query(
        `insert into ticketing.administration_grants (member_ref, role, granted_by)
         values ($1,$2,'test:duplicate')`, [staff.ref, EVENTS_ADMIN]), /administration_grants_active/);
    });
  });

  describe("a session that is not usable", () => {
    it("refuses an expired one as 401, so the person is told to sign in again", async () => {
      const token = randomUUID();
      sessions.set(token, refused("customer_session_expired"));
      const r = await call(app(), "GET", "/v1/staff/events", { auth: token });
      assert.equal(r.status, 401);
      assert.match(r.body.message, /sign in again/i);
    });

    it("refuses a missing or malformed credential as 401", async () => {
      assert.equal((await call(app(), "GET", "/v1/staff/events")).status, 401);
      assert.equal((await call(app(), "GET", "/v1/staff/events", { auth: "not-a-session" })).status, 401);
    });

    it("answers 503, not a refusal, when the identity authority cannot be reached", async () => {
      const token = randomUUID();
      sessions.set(token, {
        throws: Object.assign(new Error("down"), { name: "RewardsUnavailableError" }) });
      const r = await call(app(), "GET", "/v1/staff/events", { auth: token });
      assert.equal(r.status, 503);
      assert.equal(r.body.code, "identity_unavailable");
    });

    it("records the refusal even when nobody could be identified", async () => {
      const before = await pool.query(
        `select count(*)::int as n from ticketing.audit_events
          where outcome = 'DENIED' and actor_ref = 'unauthenticated'`);
      await call(app(), "GET", "/v1/staff/events");
      const after = await pool.query(
        `select count(*)::int as n from ticketing.audit_events
          where outcome = 'DENIED' and actor_ref = 'unauthenticated'`);
      assert.ok(after.rows[0].n > before.rows[0].n);
    });
  });

  describe("administration and scanner authority stay separate", () => {
    it("refuses a scanner role in the administration table", async () => {
      // The two vocabularies are disjoint AT THE DATABASE, so the separation
      // does not depend on any code path staying careful. A door role cannot be
      // written here, and EVENTS_ADMIN is not a value `event_staff_grants`
      // accepts either (migration 010, PR #50).
      for (const role of ["SCANNER_OPERATOR", "EVENT_MANAGER", "events_admin", "ADMIN"]) {
        await assert.rejects(pool.query(
          `insert into ticketing.administration_grants (member_ref, role, granted_by)
           values ($1,$2,'test')`, [memberRef(), role]), /administration_grant_role/, role);
      }
    });

    it("refuses a development reference in a real grant", async () => {
      // A grant is for a durable member, never for a development identity: the
      // constraint is what stops `dev:local-operator` becoming an administrator
      // of a real database.
      for (const ref of ["dev:local-operator", "supabase:0d5f", "accqui:not-a-uuid", "accqui:"]) {
        await assert.rejects(pool.query(
          `insert into ticketing.administration_grants (member_ref, role, granted_by)
           values ($1,$2,'test')`, [ref, EVENTS_ADMIN]), /administration_grant_ref/, ref);
      }
    });

    it("is programme-wide, so it names no event and cannot be event-scoped", async () => {
      const { rows } = await pool.query(`
        select column_name from information_schema.columns
         where table_schema = 'ticketing' and table_name = 'administration_grants'`);
      const columns = rows.map((r) => r.column_name);
      assert.ok(!columns.includes("event_id"),
        "administration is not scoped to an event; per-event authority is event_staff_grants");
    });

    it("reads only the administration table when deciding", async () => {
      // Structural: an administration decision that consulted a per-event table
      // would be a door role conferring programme authority.
      //
      // Comments are stripped first. The module's prose explains the separation
      // and names the other table to do so; what must not name it is the CODE.
      const source = await (await import("node:fs/promises"))
        .readFile(new URL("../src/administration.js", import.meta.url), "utf8");
      const code = source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      assert.ok(code.includes("ticketing.administration_grants"),
        "the check must read the administration table");
      assert.ok(!/event_staff_grants/.test(code),
        "the administration check must never read per-event grants");
      // And it touches no other ticketing table except the audit trail.
      const tables = new Set([...code.matchAll(/ticketing\.(\w+)/g)].map((m) => m[1]));
      assert.deepEqual([...tables].sort(), ["administration_grants", "audit_events"]);
    });
  });

  describe("the grants table itself", () => {
    it("cannot be written by the serving role", async function () {
      // Migration 013 gives ticketing_api SELECT and nothing else, so a
      // compromised API cannot grant itself administration or lock somebody out.
      const url = process.env.TEST_API_DATABASE_URL;
      if (!url) return this.skip("TEST_API_DATABASE_URL is not set");
      const api = new pg.Pool({ connectionString: url, max: 2 });
      try {
        await assert.rejects(api.query(
          `insert into ticketing.administration_grants (member_ref, role, granted_by)
           values ($1,'EVENTS_ADMIN','self')`, [memberRef()]), /permission denied/);
        await assert.rejects(api.query(
          `update ticketing.administration_grants set revoked_at = now()`), /permission denied/);
        await assert.rejects(api.query(
          "delete from ticketing.administration_grants"), /permission denied/);
        // But it can read, which is what the check needs.
        await api.query("select 1 from ticketing.administration_grants limit 1");
      } finally {
        await api.end();
      }
    });

    it("refuses a revocation that does not say who did it", async () => {
      const staff = await person({ granted: true });
      await assert.rejects(pool.query(
        `update ticketing.administration_grants set revoked_at = now()
          where member_ref = $1`, [staff.ref]), /administration_grant_revocation/);
    });
  });

  describe("the development principal", () => {
    it("needs no grant, and cannot exist in production", async () => {
      // Isolated by its three conditions, not by the grant check: it has no
      // member reference a grant could be keyed on.
      const token = "d".repeat(40);
      const development = createDevelopmentAuthorizer({
        NODE_ENV: "test", EVENTS_DEV_STAFF_AUTH: "true", EVENTS_DEV_STAFF_TOKEN: token,
        EVENTS_DEV_STAFF_ACTOR: "dev:isolated-operator",
      });
      const a = createApp({ pool, authorizer: development, env: { NODE_ENV: "test" } });
      const r = await call(a, "GET", "/v1/staff/events", { auth: token });
      assert.equal(r.status, 200);

      assert.throws(() => createDevelopmentAuthorizer({
        NODE_ENV: "production", EVENTS_DEV_STAFF_AUTH: "true", EVENTS_DEV_STAFF_TOKEN: token,
      }), /never be constructed in production/);
    });

    it("is still refused with the wrong token", async () => {
      const token = "d".repeat(40);
      const development = createDevelopmentAuthorizer({
        NODE_ENV: "test", EVENTS_DEV_STAFF_AUTH: "true", EVENTS_DEV_STAFF_TOKEN: token,
      });
      const a = createApp({ pool, authorizer: development, env: { NODE_ENV: "test" } });
      assert.equal((await call(a, "GET", "/v1/staff/events", { auth: "x".repeat(40) })).status, 403);
    });
  });

  describe("the grant check itself", () => {
    it("reports the roles somebody holds", async () => {
      const grants = new AdministrationGrants(pool);
      const staff = await person({ granted: true });
      const nobody = await person({ granted: false });
      assert.deepEqual(await grants.rolesFor(staff.ref), [EVENTS_ADMIN]);
      assert.deepEqual(await grants.rolesFor(nobody.ref), []);
    });
  });
});
