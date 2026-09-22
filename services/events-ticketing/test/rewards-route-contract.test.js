// Does the path we call actually EXIST on the Rewards service?
//
// ── WHY A MOCK CANNOT ANSWER THIS ───────────────────────────────────────────
// A stubbed transport answers whatever path it is handed, so a unit test that
// asserts "we called X" only restates the code. That is exactly how the balance
// read shipped pointing at `/v1/me/points` — this service's OWN pass-through
// name — against the Rewards origin, passed 474 tests, and returned 404 on
// first contact with the real service.
//
// So this test does not assert a URL. It DERIVES the path the production code
// would use, by letting the real adapter run against a capturing transport, and
// then asks the live Rewards service whether that path exists.
//
// A missing route answers 404. An existing route that wants credentials answers
// 401 or 403. The distinction is the whole test: we are checking the ROUTE is
// real, not that we are authorised for it.
//
// Requires TEST_REWARDS_BASE_URL (e.g. the staging Rewards API). Skipped
// without it, like every other suite that needs something outside this process.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createHttpRewardsAdapter } from "../src/rewards-adapter.js";

const rewardsBaseUrl = process.env.TEST_REWARDS_BASE_URL?.replace(/\/$/, "");

/** Run one adapter operation against a transport that records the request and
 *  then fails, so nothing real is attempted. Returns the captured path. */
async function pathUsedBy(operation) {
  const captured = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    captured.push(String(url));
    throw new Error("captured");
  };
  try {
    await operation(createHttpRewardsAdapter({
      baseUrl: "http://rewards.invalid",
      serviceToken: "service-token",
      memberToken: "member-session",
    })).catch(() => {});
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(captured.length >= 1, true, "the operation made no request");
  return new URL(captured[0]).pathname;
}

describe("Rewards route contract", { skip: !rewardsBaseUrl }, () => {
  it("the balance path this service calls exists on the real Rewards service", async () => {
    const path = await pathUsedBy((a) => a.balance("m"));
    const response = await fetch(`${rewardsBaseUrl}${path}`, {
      headers: { accept: "application/json" },
    });
    assert.notEqual(
      response.status, 404,
      `Rewards has no route at ${path}. The client is calling a path the service `
      + "does not serve, which no stubbed transport can detect.");
    assert.ok(
      [200, 401, 403].includes(response.status),
      `${path} answered ${response.status}; expected it to exist (200) or to want `
      + "credentials (401/403).");
  });

  it("our OWN pass-through name is NOT a Rewards route, which is why it must not be called", async () => {
    // `/v1/me/points` belongs to THIS service. If it ever starts existing on
    // Rewards too, the look-alike the naming was chosen to prevent has arrived
    // and this test should fail so somebody looks.
    const response = await fetch(`${rewardsBaseUrl}/v1/me/points`, {
      headers: { accept: "application/json" },
    });
    assert.equal(
      response.status, 404,
      "Rewards now serves /v1/me/points. That is this service's own pass-through "
      + "name; two authorities answering it is the confusion the naming exists to stop.");
  });

  it("the path the client derives is the Rewards one, not ours", async () => {
    const path = await pathUsedBy((a) => a.balance("m"));
    assert.equal(path, "/v1/points/balance");
    assert.notEqual(path, "/v1/me/points");
  });
});
