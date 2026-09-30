import { test } from "node:test";
import assert from "node:assert/strict";
import { DARK_ORIGIN, runDarkAuthSmoke, validateTarget } from "./renter-club-dark-auth-smoke.mjs";

const uid = "00000000-0000-4000-8000-000000000001";
test("rejects other origins and non-enumerated identities", () => {
  assert.throws(() => validateTarget("https://accqui.com", uid));
  assert.throws(() => validateTarget(`${DARK_ORIGIN}/`, uid));
  assert.throws(() => validateTarget(DARK_ORIGIN, ""));
});

function fixture({ close = true, failBalance = false } = {}) {
  let exists = false;
  const logs = [], calls = [];
  return { logs, calls,
    options: { origin: DARK_ORIGIN, uid,
      identity: { exists: async () => exists, create: async () => { exists = true; }, remove: async () => { exists = false; } },
      signIn: async () => "private-synthetic-token",
      record: (line) => logs.push(line),
      fetcher: async (url, init) => {
        calls.push({ path: url.pathname, method: init.method });
        if (init.method === "DELETE") {
          if (close) exists = false;
          return new Response(null, { status: close ? 204 : 503 });
        }
        const token = init.headers.authorization;
        if (!token || token.includes("invalid.synthetic")) return new Response("{}", { status: 401 });
        if (url.pathname === "/v1/points/balance") {
          return new Response(JSON.stringify({ available: failBalance ? 1 : 0, pending: 0, confirmed: 0 }), { status: 200 });
        }
        return new Response("{}", { status: 503, headers: { "cache-control": "private, no-store" } });
      },
    },
  };
}

test("dark auth closes account without writes to evidence, offers or funding", async () => {
  const f = fixture();
  const result = await runDarkAuthSmoke(f.options);
  assert.equal(result.passed, true);
  assert.equal(result.checks.length, 9);
  assert.deepEqual(f.calls.filter((c) => c.method !== "GET"), [{ path: "/v1/member/account", method: "DELETE" }]);
  assert.ok(!JSON.stringify(f.logs).includes("private-synthetic-token"));
  assert.ok(!JSON.stringify(f.logs).includes(uid));
});

test("failed assertion still closes synthetic account", async () => {
  const f = fixture({ failBalance: true });
  const result = await runDarkAuthSmoke(f.options);
  assert.equal(result.passed, false);
  assert.equal(result.cleanupPassed, true);
});

test("auth-only deletion never masquerades as successful Rewards cleanup", async () => {
  const f = fixture({ close: false });
  const result = await runDarkAuthSmoke(f.options);
  assert.equal(result.passed, false);
  assert.equal(result.cleanupPassed, false);
  assert.deepEqual(f.logs.at(-1), {
    event: "club_dark_auth_cleanup", identityCreated: true,
    cleanupStatus: 503, identityRemoved: true, accountClosedAndIdentityRemoved: false,
  });
});

test("uncertain provider creation is still an exact cleanup target", async () => {
  const f = fixture();
  const create = f.options.identity.create;
  f.options.identity.create = async () => { await create(); throw new Error("Lost provider response"); };
  const result = await runDarkAuthSmoke(f.options);
  assert.equal(result.passed, false);
  assert.equal(await f.options.identity.exists(uid), false);
});

test("an existing identity collision is never removed", async () => {
  const f = fixture();
  let removed = false;
  f.options.identity.exists = async () => true;
  f.options.identity.remove = async () => { removed = true; };
  const result = await runDarkAuthSmoke(f.options);
  assert.equal(result.passed, false);
  assert.equal(removed, false);
  assert.equal(f.calls.some((call) => call.method === "DELETE"), false);
});
