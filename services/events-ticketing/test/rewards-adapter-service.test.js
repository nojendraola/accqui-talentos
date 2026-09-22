// What this service actually SENDS to Rewards, over real HTTP to a stub that
// records it. No database.
//
// The two credentials are the point. `Authorization` carries THIS SERVICE's
// identity; the customer's session travels in its own header and only on
// `reserve`, because spending someone's points needs that person and nothing
// afterwards does. Before Rewards migration 016 one member credential was used
// for everything, which is why a customer could move their own hold and a worker
// could not act at all once their session had expired.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import {
  createHttpRewardsAdapter, createMetadataServiceToken,
  RewardsRefusedError, RewardsUnavailableError,
} from "../src/rewards-adapter.js";

// Refusal-versus-outage, unknown orders, reason casing and path encoding live in
// rewards-client.test.js; this file is about the boundary 016 introduced.

describe("the Rewards HTTP adapter", () => {
  let server; let origin; let requests; let reply;

  before(async () => {
    server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        requests.push({
          method: request.method,
          path: request.url,
          authorization: request.headers.authorization ?? null,
          memberAuthorization: request.headers["x-accqui-member-authorization"] ?? null,
          idempotencyKey: request.headers["idempotency-key"] ?? null,
          body: body ? JSON.parse(body) : null,
        });
        const next = reply.shift() ?? { status: 200, body: hold() };
        response.writeHead(next.status, { "content-type": "application/json" });
        response.end(JSON.stringify(next.body));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => { await new Promise((resolve) => server.close(resolve)); });
  beforeEach(() => { requests = []; reply = []; });

  const ORDER = "8a1a4e0e-0e1a-4e6b-9b1e-2c7a9f4d3b21";
  const hold = (overrides = {}) => ({
    holdId: "0f2f2b6c-3b7f-4b53-9d0e-6a1a5c2b1d44", orderRef: ORDER, points: 800,
    status: "held", heldAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    paymentAttemptRef: null, sourceGeneration: 1, ...overrides,
  });

  const adapter = (options = {}) => createHttpRewardsAdapter({
    baseUrl: origin, serviceToken: "service-token", memberToken: "member-session", ...options });

  it("sends its own identity on every call, and the customer's only to reserve", async () => {
    const rewards = adapter();
    await rewards.reserve({ memberRef: "supabase:m", orderRef: ORDER, points: 800 });
    await rewards.attachPaymentAttempt({
      memberRef: "supabase:m", holdId: "h", orderRef: ORDER, paymentAttemptRef: "pi_1", sourceGeneration: 2 });
    await rewards.redeem({ memberRef: "supabase:m", holdId: "h", orderRef: ORDER, settlementRef: "pi_1" });

    for (const request of requests) {
      assert.equal(request.authorization, "Bearer service-token", `${request.path} must prove this service`);
    }
    assert.equal(requests[0].memberAuthorization, "Bearer member-session", "reserve carries the customer");
    assert.equal(requests[1].memberAuthorization, null, "an attempt does not");
    assert.equal(requests[2].memberAuthorization, null, "and settlement certainly does not");
  });

  it("refuses to spend without a customer session, but settles and releases without one", async () => {
    // A worker has no session — by design, since it runs long after checkout.
    const worker = adapter({ memberToken: undefined });
    await assert.rejects(
      () => worker.reserve({ memberRef: "supabase:m", orderRef: ORDER, points: 800 }),
      (error) => error instanceof RewardsRefusedError && error.code === "customer_session_required");
    assert.equal(requests.length, 0, "and it does not even ask");

    reply = [
      { status: 200, body: hold({ paymentAttemptRef: null, sourceGeneration: 3 }) },
      { status: 200, body: hold({ status: "released", sourceGeneration: 4 }) },
      { status: 200, body: hold({ status: "redeemed", settlementRef: "pi_1" }) },
    ];
    await worker.clearPaymentAttempt({
      memberRef: "supabase:m", holdId: "h", orderRef: ORDER, paymentAttemptRef: "pi_1", sourceGeneration: 3 });
    await worker.release({
      memberRef: "supabase:m", holdId: "h", orderRef: ORDER, reason: "PAYMENT_ABANDONED", sourceGeneration: 4 });
    await worker.redeem({ memberRef: "supabase:m", holdId: "h", orderRef: ORDER, settlementRef: "pi_1" });
    assert.equal(requests.length, 3);
  });

  it("names the order and the decision on every mutation, with a key stable across retries", async () => {
    const rewards = adapter();
    await rewards.attachPaymentAttempt({
      memberRef: "supabase:m", holdId: "h", orderRef: ORDER, paymentAttemptRef: "pi_1", sourceGeneration: 7 });
    await rewards.release({
      memberRef: "supabase:m", holdId: "h", orderRef: ORDER, reason: "CUSTOMER_CANCELLED", sourceGeneration: 8 });

    assert.deepEqual(requests[0].body, { orderRef: ORDER, paymentAttemptRef: "pi_1", sourceGeneration: 7 });
    assert.equal(requests[0].idempotencyKey, `events-order:${ORDER}:g7:attach`);
    assert.equal(requests[0].path, "/v1/service/events/points/holds/h/payment-attempt");
    // Rewards speaks lower case; the seam speaks upper case.
    assert.deepEqual(requests[1].body, { orderRef: ORDER, reason: "customer_cancelled", sourceGeneration: 8 });
    assert.equal(requests[1].idempotencyKey, `events-order:${ORDER}:g8:release`);
  });

  it("omits the attempt reference only when confirming that none is open", async () => {
    const rewards = adapter();
    await rewards.clearPaymentAttempt({
      memberRef: "supabase:m", holdId: "h", orderRef: ORDER, sourceGeneration: 5 });
    assert.deepEqual(requests[0].body, { orderRef: ORDER, sourceGeneration: 5 });
  });

  it("asks who the customer is with the customer's own session, and stores only the answer", async () => {
    const rewards = adapter();
    reply = [{ status: 200, body: { memberRef: "accqui:11111111-2222-4333-8444-555555555555" } }];
    const resolved = await rewards.resolveMember({ memberToken: "the-customers-session" });
    assert.deepEqual(resolved, { memberRef: "accqui:11111111-2222-4333-8444-555555555555" });
    assert.equal(requests[0].path, "/v1/service/events/members/resolve");
    assert.equal(requests[0].authorization, "Bearer service-token", "this service proves who IT is");
    assert.equal(requests[0].memberAuthorization, "Bearer the-customers-session",
      "the session for THIS request wins over any configured token");
    assert.equal(requests[0].body, null, "nothing about the member is sent in a body");

    // No session, no question: a service must not ask "who is this" with nobody.
    await assert.rejects(() => rewards.resolveMember({}),
      (error) => error instanceof RewardsRefusedError && error.code === "customer_session_required");
    assert.equal(requests.length, 1, "and it does not call");
  });

  it("keeps a refusal about ordering apart from the service being unreachable", async () => {
    const rewards = adapter();
    reply = [{ status: 409, body: {
      code: "stale_generation", message: "A newer decision has already been applied",
      hold: hold({ paymentAttemptRef: "pi_new", sourceGeneration: 9 }) } }];
    const refusal = await rewards.attachPaymentAttempt({
      memberRef: "supabase:m", holdId: "h", orderRef: ORDER, paymentAttemptRef: "pi_old", sourceGeneration: 2,
    }).catch((error) => error);
    assert.ok(refusal instanceof RewardsRefusedError);
    assert.equal(refusal.code, "stale_generation");
    // The current state travels with the refusal, so a caller that was overtaken
    // converges without a second round trip.
    assert.equal(refusal.hold.sourceGeneration, 9);
    assert.equal(refusal.hold.paymentAttemptRef, "pi_new");

    reply = [{ status: 503, body: { code: "service_unavailable", message: "off" } }];
    await assert.rejects(() => rewards.attachPaymentAttempt({
      memberRef: "supabase:m", holdId: "h", orderRef: ORDER, paymentAttemptRef: "pi", sourceGeneration: 3,
    }), (error) => error instanceof RewardsUnavailableError);
  });

  it("fetches its own identity token from the metadata server, and reuses it", async () => {
    // How the service authenticates on Cloud Run: a short-lived Google token,
    // fetched per process and never stored. No service-account key exists.
    const metadata = createServer((request, response) => {
      requests.push({ path: request.url, flavour: request.headers["metadata-flavor"] });
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("identity-token\n");
    });
    await new Promise((resolve) => metadata.listen(0, "127.0.0.1", resolve));
    try {
      const host = `127.0.0.1:${metadata.address().port}`;
      const token = createMetadataServiceToken("https://rewards.test", { GCE_METADATA_HOST: host });
      assert.equal(await token(), "identity-token");
      assert.equal(await token(), "identity-token");
      assert.equal(requests.length, 1, "the token is reused until it is nearly expired");
      assert.equal(requests[0].flavour, "Google");
      assert.match(requests[0].path, /audience=https%3A%2F%2Frewards.test/);
    } finally {
      await new Promise((resolve) => metadata.close(resolve));
    }
  });

  it("has no refund, reversal or member-mutation surface at all", async () => {
    const rewards = adapter();
    assert.equal(rewards.reverse, undefined, "refunds are handled by a person, not by this seam");
    assert.deepEqual(
      Object.keys(rewards).filter((name) => name !== "kind").sort(),
      ["attachPaymentAttempt", "balance", "clearPaymentAttempt", "inspect", "redeem",
        "release", "reserve", "resolveMember"]);
    void randomUUID();
  });
});
