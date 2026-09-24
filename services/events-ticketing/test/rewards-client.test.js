// The HTTP Rewards client — pure, with a stubbed transport.
//
// These test the ADAPTER's contract with the order code: which failures are
// refusals the customer should read, which are outages the order path must not
// mistake for refusals, and that no credential is ever invented. They do NOT
// test the Rewards service; that has its own suite against a real database in
// nojendraola/accqui-mobile.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import {
  createDevelopmentRewardsAdapter, createHttpRewardsAdapter, resolveRewardsAdapter,
  RewardsUnavailableError, RewardsRefusedError, REWARDS_RELEASE_REASONS, rewardsReleaseReason,
} from "../src/rewards-adapter.js";

/** Every release reason the database can hold, read from the migrations
 *  themselves, plus the one the order code sends for an unrecorded release. */
function eventsReleaseReasons() {
  const dir = new URL("../db/", import.meta.url);
  const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
  const created = /create type ticketing\.order_release_reason as enum \(([^;]*?)\);/s.exec(sql)[1];
  const labels = [...created.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
  for (const m of sql.matchAll(/alter type ticketing\.order_release_reason add value '([A-Z_]+)'/g)) labels.push(m[1]);
  return [...new Set([...labels, "ORDER_ABANDONED"])];
}

/** A fetch stub that records what it was asked and answers what it was told. */
function transport(responses) {
  const calls = [];
  const fetchStub = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body ?? {}), {
      status: next.status ?? 200, headers: { "content-type": "application/json" },
    });
  };
  return { calls, fetchStub };
}

function withFetch(fetchStub, run) {
  const original = globalThis.fetch;
  globalThis.fetch = fetchStub;
  return Promise.resolve(run()).finally(() => { globalThis.fetch = original; });
}

describe("the Rewards seam resolver", () => {
  it("prefers a configured Rewards service, in every environment", () => {
    assert.equal(resolveRewardsAdapter({
      EVENTS_REWARDS_API_BASE_URL: "http://127.0.0.1:8200" }).kind, "rewards-service");
    // A configured URL is an operator's explicit statement, so it wins in
    // production too — unlike the stand-in, which cannot exist there at all.
    // In production it must also say whose identity this service speaks with.
    assert.equal(resolveRewardsAdapter({
      NODE_ENV: "production", EVENTS_REWARDS_API_BASE_URL: "https://rewards.example",
      EVENTS_REWARDS_SERVICE_AUDIENCE: "https://rewards.example" }).kind,
    "rewards-service");
    assert.throws(() => resolveRewardsAdapter({
      NODE_ENV: "production", EVENTS_REWARDS_API_BASE_URL: "https://rewards.example" }),
    /EVENTS_REWARDS_SERVICE_AUDIENCE is required/);
  });

  it("falls back to the stand-in only in development, with the flag set", () => {
    assert.equal(resolveRewardsAdapter({
      NODE_ENV: "test", EVENTS_DEV_REWARDS_ADAPTER: "true" }).kind, "development");
    assert.equal(resolveRewardsAdapter({ NODE_ENV: "test" }).kind, "production");
  });

  it("never silently substitutes the stand-in when a URL is configured", () => {
    // If both are set the real client wins. A silent downgrade to in-memory
    // points would let a member spend points no ledger recorded.
    assert.equal(resolveRewardsAdapter({
      NODE_ENV: "test", EVENTS_DEV_REWARDS_ADAPTER: "true",
      EVENTS_REWARDS_API_BASE_URL: "http://127.0.0.1:8200",
    }).kind, "rewards-service");
  });

  it("refuses a malformed base URL rather than guessing an origin", () => {
    assert.throws(() => createHttpRewardsAdapter({ baseUrl: "not-a-url" }), /absolute URL/);
    assert.throws(() => createHttpRewardsAdapter({ baseUrl: "" }), /required/);
  });
});

describe("the HTTP Rewards client", () => {
  // Two credentials since Rewards migration 016: this service's own identity on
  // every call, and the customer's session only where spending their points
  // requires them to be there.
  const adapter = (_responses, overrides = {}) => createHttpRewardsAdapter({
    baseUrl: "http://rewards.invalid", serviceToken: "service-token", memberToken: "member-session",
    ...overrides });

  it("reports the ledger's encumbered figure as spendable, without recomputing it", async () => {
    const { calls, fetchStub } = transport([
      { body: { confirmed: 2470, pending: -600, available: 1870 } }]);
    const balance = await withFetch(fetchStub, () => adapter([]).balance("m"));
    assert.deepEqual(balance, {
      confirmed: 2470, spendable: 1870, pending: -600, source: "rewards-service" });
    // The REWARDS path. `/v1/me/points` is THIS service's own pass-through,
    // named differently on purpose so a look-alike never starts a second
    // authority. This assertion used to pin the inverted version, which is
    // exactly why the unit test passed while staging answered 404.
    assert.equal(calls[0].url, "http://rewards.invalid/v1/points/balance");
    assert.notEqual(calls[0].url, "http://rewards.invalid/v1/me/points");
    // A member-facing READ, on the member's own credential.
    assert.equal(calls[0].headers.authorization, "Bearer member-session");
  });

  it("forwards both credentials on a reservation and never sends a member id in a body", async () => {
    const { calls, fetchStub } = transport([{ status: 201, body: { holdId: "h1", status: "held", points: 600 } }]);
    await withFetch(fetchStub, () => adapter([]).reserve({
      memberRef: "dev:someone", orderRef: "o1", points: 600 }));
    assert.equal(calls[0].url, "http://rewards.invalid/v1/service/events/points/holds");
    assert.equal(calls[0].headers.authorization, "Bearer service-token");
    assert.equal(calls[0].headers["x-accqui-member-authorization"], "Bearer member-session");
    assert.deepEqual(calls[0].body, { orderRef: "o1", points: 600 });
    assert.ok(!JSON.stringify(calls[0].body).includes("dev:someone"),
      "the member must be resolved from the credential, never from the body");
  });

  it("refuses to call at all without this service's own credential", async () => {
    const { calls, fetchStub } = transport([]);
    // Built directly rather than through the helper: passing `undefined` to a
    // defaulted parameter would have silently restored the default token, and
    // the test would have proved nothing.
    const noCredential = createHttpRewardsAdapter({ baseUrl: "http://rewards.invalid" });
    await withFetch(fetchStub, async () => {
      await assert.rejects(() => noCredential.inspect({ memberRef: "m", orderRef: "o" }),
        (e) => e instanceof RewardsUnavailableError && /never mints a member credential/.test(e.message));
    });
    assert.equal(calls.length, 0, "no request may be attempted");
  });

  it("separates a refusal from an outage", async () => {
    // A 409 is the ledger speaking and the customer should read it.
    const refused = transport([{ status: 409, body: { code: "insufficient_points", message: "Not enough." } }]);
    await withFetch(refused.fetchStub, async () => {
      await assert.rejects(() => adapter([]).reserve({ memberRef: "m", orderRef: "o", points: 9 }),
        (e) => e instanceof RewardsRefusedError && e.code === "insufficient_points");
    });
    // A 503 is not. Treating it as a refusal would tell a customer they cannot
    // afford something when in fact nobody asked.
    const down = transport([{ status: 503, body: { message: "unavailable" } }]);
    await withFetch(down.fetchStub, async () => {
      await assert.rejects(() => adapter([]).reserve({ memberRef: "m", orderRef: "o", points: 9 }),
        (e) => e instanceof RewardsUnavailableError);
    });
  });

  it("treats an unreachable service as unavailable, not as a refusal", async () => {
    const { fetchStub } = transport([new Error("connect ECONNREFUSED")]);
    await withFetch(fetchStub, async () => {
      await assert.rejects(() => adapter([]).balance("m"),
        (e) => e instanceof RewardsUnavailableError && /could not be reached/.test(e.message));
    });
  });

  it("reports an unknown order as unknown rather than as an error", async () => {
    const { fetchStub } = transport([{ status: 404, body: { code: "hold_not_found" } }]);
    const result = await withFetch(fetchStub, () => adapter([]).inspect({ memberRef: "m", orderRef: "o" }));
    assert.deepEqual(result, { known: false, source: "rewards-service" });
  });

  it("does NOT report every refusal as an unknown order", async () => {
    // FOUND IN REVIEW. Swallowing all refusals here meant a suspended member or
    // a revoked capability read as "nothing is held" — the most dangerous
    // possible answer to the question inspect exists to settle, because the
    // caller's next move is to reserve again.
    for (const code of ["member_inactive", "already_redeemed", "hold_released"]) {
      const { fetchStub } = transport([{ status: 409, body: { code, message: "no" } }]);
      await withFetch(fetchStub, async () => {
        await assert.rejects(() => adapter([]).inspect({ memberRef: "m", orderRef: "o" }),
          (e) => e instanceof RewardsRefusedError && e.code === code);
      });
    }
  });

  it("translates release reasons to the casing Rewards expects", async () => {
    const { calls, fetchStub } = transport([{ body: { holdId: "h1", status: "released", releasedReason: "payment_failed" } }]);
    const view = await withFetch(fetchStub, () => adapter([]).release({
      memberRef: "m", holdId: "h1", orderRef: "o1", reason: "PAYMENT_FAILED", sourceGeneration: 3 }));
    assert.deepEqual(calls[0].body, { orderRef: "o1", reason: "payment_failed", sourceGeneration: 3 });
    // and back again, so the order code never learns which adapter it holds.
    assert.equal(view.status, "RELEASED");
    assert.equal(view.releasedReason, "PAYMENT_FAILED");
  });

  it("sends Rewards only a release reason it accepts, for every reason Events can hold", async () => {
    const reasons = eventsReleaseReasons();
    assert.ok(reasons.includes("POINTS_HOLD_FAILED") && reasons.length >= 7, `read ${reasons}`);
    for (const reason of reasons) {
      const { calls, fetchStub } = transport([{ body: { holdId: "h1", status: "released" } }]);
      await withFetch(fetchStub, () => adapter([]).release({
        memberRef: "m", holdId: "h1", orderRef: "o1", reason, sourceGeneration: 1 }));
      assert.ok(REWARDS_RELEASE_REASONS.map((r) => r.toLowerCase()).includes(calls[0].body.reason),
        `${reason} was sent as ${calls[0].body.reason}, which Rewards answers 400 on every retry`);
    }
    assert.equal(rewardsReleaseReason("POINTS_HOLD_FAILED"), "PAYMENT_ABANDONED");
    assert.equal(rewardsReleaseReason("ORDER_ABANDONED"), "PAYMENT_ABANDONED");
  });

  it("refuses to send a reason with no Rewards equivalent, rather than one Rewards will refuse", async () => {
    assert.throws(() => rewardsReleaseReason("SOMETHING_NEW"), /no Rewards equivalent/);
    const { calls, fetchStub } = transport([]);
    await assert.rejects(() => withFetch(fetchStub, () => adapter([]).release({
      memberRef: "m", holdId: "h1", orderRef: "o1", reason: "SOMETHING_NEW", sourceGeneration: 1 })));
    assert.equal(calls.length, 0, "nothing was sent");
  });

  it("the development stand-in translates reasons the same way, so tests see what Rewards would", async () => {
    const dev = createDevelopmentRewardsAdapter({ NODE_ENV: "test", EVENTS_DEV_REWARDS_ADAPTER: "true" });
    await assert.rejects(() => dev.release({ memberRef: "dev:m", holdId: "h", orderRef: "o", reason: "SOMETHING_NEW", sourceGeneration: 1 }),
      /no Rewards equivalent/);
  });

  it("addresses a hold by a path-encoded id", async () => {
    const { calls, fetchStub } = transport([{ body: { holdId: "a/b", status: "redeemed" } }]);
    await withFetch(fetchStub, () => adapter([]).redeem({
      memberRef: "m", holdId: "a/b", orderRef: "o1", settlementRef: "pi_1" }));
    assert.ok(calls[0].url.endsWith("/v1/service/events/points/holds/a%2Fb/redeem"),
      `a hold id is never interpolated raw: ${calls[0].url}`);
  });
});
