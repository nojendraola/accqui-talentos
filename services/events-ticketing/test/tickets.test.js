// Tickets: credentials, issuance, My tickets, delivery.
//
// WHAT THESE TESTS ARE, AND ARE NOT:
//
// The credential tests are REAL cryptography: ES256 over the canonical bytes
// with node:crypto. Tampering, a wrong event, an unknown key and a development
// credential offered to a production verifier all genuinely fail.
//
// The issuance tests run against REAL PostgreSQL — the triggers, uniqueness
// and deferred checks in migration 007 are exercised, not mocked — but with
// the DEVELOPMENT payment provider and the DEVELOPMENT Rewards adapter. They
// prove this service's issuance rules. They prove nothing about Stripe, the
// hosted Rewards API, a production key, or a phone scanner.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createHmac, createPublicKey, generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { EventsRepository } from "../src/repository.js";
import { OrdersRepository } from "../src/orders.js";
import { PaymentsRepository } from "../src/payments.js";
import { TicketsRepository, ticketReference } from "../src/tickets.js";
import {
  createTicketSigner, parseCredential, resolveTicketSigner, verifyCredential, keyIdFor,
} from "../src/ticket-credentials.js";
import { createDevelopmentMailCapture, resolveTicketMailer } from "../src/ticket-mail.js";
import { createDevelopmentPaymentProvider } from "../src/stripe.js";
import { createDevelopmentRewardsAdapter } from "../src/rewards-adapter.js";
import { createHttpServer } from "../src/api.js";
import { createDevelopmentAuthorizer, createDevelopmentMemberAuthorizer } from "../src/authorization.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const STAFF = { kind: "STAFF", ref: "dev:tester", scope: "accqui", source: "development" };
const SECRET = "whsec_test_secret";

const newPem = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  .privateKey.export({ type: "pkcs8", format: "pem" });

/* ── Pure: the credential ────────────────────────────────────────────────── */

describe("ticket credentials", () => {
  const signer = createTicketSigner(newPem());
  const keys = new Map([[signer.keyId, { trustDomain: "DEVELOPMENT", publicJwk: signer.publicJwk }]]);
  const ticketId = randomUUID();
  const eventId = randomUUID();
  const credential = signer.sign({ ticketId, eventId });

  it("is compact ASCII carrying version, domain, key, ticket, event and signature", () => {
    assert.match(credential, /^ACQT1\.DEV\.dev-[0-9a-f]{16}\./);
    assert.ok(credential.length <= 256);
    const parsed = parseCredential(credential);
    assert.equal(parsed.ticketId, ticketId);
    assert.equal(parsed.eventId, eventId);
    assert.equal(parsed.keyId, signer.keyId);
    assert.equal(Buffer.from(parsed.signature, "base64url").length, 64, "IEEE P1363 r||s");
  });

  it("verifies for the right event under the development domain", () => {
    const result = verifyCredential(credential, { trustDomain: "DEVELOPMENT", keys, expectedEventId: eventId });
    assert.equal(result.ok, true);
    assert.equal(result.ticketId, ticketId);
  });

  it("refuses the wrong event", () => {
    const result = verifyCredential(credential, { trustDomain: "DEVELOPMENT", keys, expectedEventId: randomUUID() });
    assert.deepEqual([result.ok, result.reason], [false, "wrong_event"]);
  });

  it("refuses a tampered signature, ticket id, event id or key id", () => {
    const parts = credential.split(".");
    const flip = (text) => (text[0] === "A" ? "B" : "A") + text.slice(1);
    const variants = [
      [...parts.slice(0, 5), flip(parts[5])],
      [...parts.slice(0, 3), randomUUID(), ...parts.slice(4)],
      [...parts.slice(0, 4), randomUUID(), parts[5]],
    ];
    for (const variant of variants) {
      const result = verifyCredential(variant.join("."), { trustDomain: "DEVELOPMENT", keys });
      assert.equal(result.ok, false);
      assert.equal(result.reason, "bad_signature", variant.join("."));
    }
    const otherKey = [parts[0], parts[1], "dev-0000000000000000", ...parts.slice(3)].join(".");
    assert.equal(verifyCredential(otherKey, { trustDomain: "DEVELOPMENT", keys }).reason, "unknown_key");
  });

  it("refuses a signature made by a different key under a registered key id", () => {
    const impostor = createTicketSigner(newPem());
    const forged = impostor.sign({ ticketId, eventId }).split(".");
    forged[2] = signer.keyId;
    assert.equal(verifyCredential(forged.join("."), { trustDomain: "DEVELOPMENT", keys }).reason, "bad_signature");
  });

  it("is refused by a PRODUCTION verifier before any key is consulted", () => {
    // Even with the development key present in the key set, a production
    // verifier refuses on the trust domain.
    const leaky = new Map([[signer.keyId, { trustDomain: "PRODUCTION", publicJwk: signer.publicJwk }]]);
    for (const set of [keys, leaky]) {
      const result = verifyCredential(credential, { trustDomain: "PRODUCTION", keys: set, expectedEventId: eventId });
      assert.deepEqual([result.ok, result.reason], [false, "untrusted_trust_domain"]);
    }
  });

  it("refuses a development key that is listed under another domain", () => {
    const mislabelled = new Map([[signer.keyId, { trustDomain: "PRODUCTION", publicJwk: signer.publicJwk }]]);
    assert.equal(verifyCredential(credential, { trustDomain: "DEVELOPMENT", keys: mislabelled }).reason, "unknown_key");
  });

  it("treats malformed input as malformed, never as a best-effort match", () => {
    for (const bad of [null, 42, "", "ACQT1", credential.toUpperCase(), `${credential}x`, ` ${credential}`,
      credential.replace("ACQT1", "ACQT2"), "x".repeat(300)]) {
      assert.equal(verifyCredential(bad, { trustDomain: "DEVELOPMENT", keys }).reason, "malformed");
    }
  });

  it("exposes the public key only", () => {
    assert.deepEqual(Object.keys(signer.publicJwk).sort(), ["crv", "kty", "x", "y"]);
    assert.equal(JSON.stringify(signer).includes("PRIVATE"), false);
    assert.equal(signer.keyId, keyIdFor(createPublicKey({ key: signer.publicJwk, format: "jwk" })),
      "the key id is derived from the public key");
  });

  it("cannot be constructed in production, whatever else is set", () => {
    const env = { NODE_ENV: "production", EVENTS_DEV_TICKET_ISSUANCE: "true",
      EVENTS_DEV_TICKET_SIGNING_KEY_FILE: "/nonexistent" };
    assert.equal(resolveTicketSigner(env), null);
    assert.equal(resolveTicketMailer({ NODE_ENV: "production", EVENTS_DEV_MAIL_CAPTURE_DIR: "/tmp/x" }), null);
  });

  it("is off unless explicitly switched on, and fails loudly when misconfigured", () => {
    assert.equal(resolveTicketSigner({ NODE_ENV: "development" }), null);
    assert.throws(() => resolveTicketSigner({ NODE_ENV: "development", EVENTS_DEV_TICKET_ISSUANCE: "true" }),
      /SIGNING_KEY_FILE/);
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
    assert.throws(() => resolveTicketSigner({ NODE_ENV: "development", EVENTS_DEV_TICKET_ISSUANCE: "true",
      EVENTS_DEV_TICKET_SIGNING_KEY_FILE: "k" }, { readFile: () => rsa }), /P-256/);
    const ok = resolveTicketSigner({ NODE_ENV: "development", EVENTS_DEV_TICKET_ISSUANCE: "true",
      EVENTS_DEV_TICKET_SIGNING_KEY_FILE: "k" }, { readFile: () => newPem() });
    assert.equal(ok.trustDomain, "DEVELOPMENT");
  });
});

/* ── Against real PostgreSQL ─────────────────────────────────────────────── */

describe("ticket issuance", { skip: !DATABASE_URL && "TEST_DATABASE_URL is not set" }, () => {
  let pool; let repo; let rewards; let orders; let provider; let payments; let tickets; let signer;
  let mailDir; let mailer;
  const member = () => `dev:ticket-holder-${randomUUID()}`;

  before(async () => {
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 20 });
    repo = new EventsRepository(pool);
    rewards = createDevelopmentRewardsAdapter({
      NODE_ENV: "test", EVENTS_DEV_REWARDS_ADAPTER: "true", EVENTS_DEV_REWARDS_SEED_POINTS: "2470" });
    orders = new OrdersRepository(pool, rewards, { NODE_ENV: "test" });
    provider = createDevelopmentPaymentProvider({ NODE_ENV: "test", EVENTS_DEV_PAYMENTS: "true" });
    signer = createTicketSigner(newPem());
    mailDir = mkdtempSync(join(tmpdir(), "accqui-mail-"));
    mailer = createDevelopmentMailCapture({ directory: mailDir });
    tickets = new TicketsRepository(pool, { signer, rewards, mailer, env: { NODE_ENV: "test" } });
    payments = new PaymentsRepository(pool, {
      provider, webhookSecret: SECRET, orders, rewards, tickets, env: { NODE_ENV: "test" } });
  });
  after(async () => { await pool.end(); });

  async function published(overrides = {}) {
    const event = await repo.createEvent(STAFF, {
      title: "Ticket Test Event", description: "A test event.",
      venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
      startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
      timezone: "Europe/London", entryConditions: [],
      regularPence: 1200, minimumPence: 1000, allocation: 50,
      ...overrides,
    }, { requestId: "t" });
    await repo.transition(STAFF, event.id, "PUBLISHED", { requestId: "t" });
    return repo.getForStaff(event.id);
  }

  async function reserved(m, { quantity = 3, requestedPoints = 1200, event } = {}) {
    const ev = event ?? await published();
    const { order } = await orders.reserve({
      memberRef: m, eventId: ev.id, quantity, requestedPoints, pricingVersion: ev.pricingVersion,
      idempotencyKey: `tix-${randomUUID()}`, requestId: "t",
      // Where the tickets go. Recorded with the order in one transaction
      // (migration 014); without it there is nothing to deliver to, which the
      // delivery tests below rely on being present.
      deliveryEmail: `order-${randomUUID().slice(0, 8)}@example.test`,
    });
    return { event: ev, order };
  }

  function signedEvent(type, intentId, extra = {}) {
    const body = { id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`, type,
      created: Math.floor(Date.now() / 1000), data: { object: { id: intentId, ...extra } } };
    const raw = Buffer.from(JSON.stringify(body));
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", SECRET).update(Buffer.concat([Buffer.from(`${t}.`), raw])).digest("hex");
    return { rawBody: raw, signatureHeader: `t=${t},v1=${v1}` };
  }

  /** Pay through the webhook path (not the success URL), and drain settlement
   *  only. Returns the order, PAID, with issuance still queued. */
  async function paidOrder(m, options) {
    const { event, order } = await reserved(m, options);
    const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    await payments.handleWebhook(signedEvent("payment_intent.succeeded", intent.paymentIntentId,
      { amount_received: order.payablePence }));
    const settled = await payments.drainOutbox({ orderId: order.id });
    assert.ok(settled.some((p) => p.kind === "SETTLE_ORDER" && p.outcome === "done"));
    return { event, order: await orders.get(order.id, m) };
  }

  const count = async (sql, params) => (await pool.query(sql, params)).rows[0].n;
  const ticketCount = (orderId) => count("select count(*)::int as n from ticketing.tickets where order_id = $1", [orderId]);

  describe("issuing", () => {
    it("issues one signed ticket per frozen order line after settlement, through the outbox", async () => {
      const m = member();
      const { event, order } = await paidOrder(m);
      assert.equal(order.status, "PAID");
      assert.equal(order.fulfilmentStatus, "PENDING", "settlement alone issues nothing");
      assert.equal(await ticketCount(order.id), 0);

      const processed = await payments.drainOutbox({ orderId: order.id });
      assert.ok(processed.some((p) => p.kind === "ISSUE_TICKETS" && p.outcome === "done"), JSON.stringify(processed));

      const view = await tickets.getForOrder(order.id, m);
      assert.equal(view.fulfilmentStatus, "ISSUED");
      assert.deepEqual(view.tickets.map((t) => t.ordinal), [1, 2, 3]);
      const keys = new Map((await tickets.verificationKeys()).map((k) => [k.keyId, k]));
      for (const t of view.tickets) {
        assert.equal(t.trustDomain, "DEVELOPMENT");
        assert.equal(t.validForEntry, false);
        assert.match(t.label, /TEST TICKET/);
        assert.equal(t.reference, ticketReference(t.id));
        const verified = verifyCredential(t.credential, { trustDomain: "DEVELOPMENT", keys, expectedEventId: event.id });
        assert.equal(verified.ok, true);
        assert.equal(verified.ticketId, t.id);
        assert.equal(t.payablePence, 1000);
        assert.equal(t.pointsApplied, 400);
      }
      assert.equal((await orders.get(order.id, m)).fulfilmentStatus, "ISSUED");
    });

    it("issues a no-points order without asking Rewards for a redemption", async () => {
      const m = member();
      const { order } = await paidOrder(m, { quantity: 1, requestedPoints: 0 });
      const result = await tickets.issueForOrder({ orderId: order.id });
      assert.equal(result.status, "issued");
      const { rows } = await pool.query(
        "select points_redeemed, points_redemption_ref from ticketing.ticket_issuances where order_id = $1", [order.id]);
      assert.deepEqual(rows[0], { points_redeemed: 0, points_redemption_ref: null });
    });

    it("does nothing for an order that only reached a success URL", async () => {
      // The browser landing on /confirmation proves nothing. An order whose
      // payment is open but not observed as succeeded cannot issue.
      const m = member();
      const { order } = await reserved(m);
      await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
      await assert.rejects(tickets.issueForOrder({ orderId: order.id }), (e) => e.code === "order_not_paid");
      assert.equal(await ticketCount(order.id), 0);
    });

    it("refuses an order marked PAID by the staff development settlement, with no payment", async () => {
      const m = member();
      const { order } = await reserved(m, { quantity: 2, requestedPoints: 0 });
      const paid = await orders.markPaid(order.id, m, "development-settlement", { requestId: "t" });
      assert.equal(paid.status, "PAID");
      await assert.rejects(tickets.issueForOrder({ orderId: order.id }), (e) => e.code === "payment_not_verified");
      assert.equal(await ticketCount(order.id), 0);
    });

    it("refuses while Rewards does not report the points as redeemed", async () => {
      const m = member();
      const { order } = await paidOrder(m);
      const stubborn = { ...rewards, inspect: async (args) => ({ ...(await rewards.inspect(args)), status: "HELD" }) };
      const refusing = new TicketsRepository(pool, { signer, rewards: stubborn, mailer });
      await assert.rejects(refusing.issueForOrder({ orderId: order.id }), (e) => e.code === "points_unconfirmed");
      const unknown = new TicketsRepository(pool, { signer, rewards: { inspect: async () => ({ known: false }) }, mailer });
      await assert.rejects(unknown.issueForOrder({ orderId: order.id }), (e) => e.code === "points_unconfirmed");
      assert.equal(await ticketCount(order.id), 0);
      assert.equal((await orders.get(order.id, m)).fulfilmentStatus, "PENDING");
    });

    it("refuses without an issuer and leaves the work queued", async () => {
      const m = member();
      const { order } = await paidOrder(m, { quantity: 1, requestedPoints: 0 });
      const none = new TicketsRepository(pool, { signer: null, rewards, mailer });
      await assert.rejects(none.issueForOrder({ orderId: order.id }), (e) => e.code === "issuer_unavailable");
      assert.equal(await ticketCount(order.id), 0);
    });
  });

  describe("exactly once", () => {
    it("returns the same tickets on a retry", async () => {
      const m = member();
      const { order } = await paidOrder(m);
      const first = await tickets.issueForOrder({ orderId: order.id });
      const second = await tickets.issueForOrder({ orderId: order.id });
      assert.equal(first.status, "issued");
      assert.equal(second.status, "already_issued");
      assert.deepEqual(second.tickets.map((t) => t.id), first.tickets.map((t) => t.id));
      assert.equal(await ticketCount(order.id), 3);
    });

    it("issues one set when several workers race for the same order", async () => {
      const m = member();
      const { order } = await paidOrder(m);
      const workers = Array.from({ length: 6 }, () =>
        new TicketsRepository(pool, { signer, rewards, mailer }));
      const results = await Promise.all(workers.map((w) => w.issueForOrder({ orderId: order.id })));
      assert.equal(results.filter((r) => r.status === "issued").length, 1);
      const ids = new Set(results.flatMap((r) => r.tickets.map((t) => t.id)));
      assert.equal(ids.size, 3, "every caller sees the one committed set");
      assert.equal(await ticketCount(order.id), 3);
      assert.equal(await count("select count(*)::int as n from ticketing.ticket_issuances where order_id = $1", [order.id]), 1);
    });

    it("survives a worker dying mid-issuance with nothing partial, then issues once", async () => {
      const m = member();
      const { order } = await paidOrder(m);
      const crashing = new TicketsRepository(pool, { signer, rewards, mailer, hooks: {
        beforeCommit: async () => { throw new Error("worker killed after writing every row, before commit"); },
      } });
      const crashedQueue = new PaymentsRepository(pool, {
        provider, webhookSecret: SECRET, orders, rewards, tickets: crashing, env: { NODE_ENV: "test" } });

      const crashed = await crashedQueue.drainOutbox({ orderId: order.id });
      assert.ok(crashed.some((p) => p.kind === "ISSUE_TICKETS" && p.outcome === "retry"));
      assert.equal(await ticketCount(order.id), 0, "nothing partial survives");
      assert.equal(await count("select count(*)::int as n from ticketing.ticket_issuances where order_id = $1", [order.id]), 0);
      assert.equal((await orders.get(order.id, m)).fulfilmentStatus, "PENDING");

      // The item was retried later by a healthy worker.
      const later = await payments.drainOutbox({ orderId: order.id, now: new Date(Date.now() + 3_600_000) });
      assert.ok(later.some((p) => p.kind === "ISSUE_TICKETS" && p.outcome === "done"), JSON.stringify(later));
      assert.equal(await ticketCount(order.id), 3);
      // And replaying the settled item again changes nothing.
      await tickets.issueForOrder({ orderId: order.id });
      assert.equal(await ticketCount(order.id), 3);
    });

    it("keeps one issuance item per order however often settlement is replayed", async () => {
      const m = member();
      const { order } = await paidOrder(m, { quantity: 1, requestedPoints: 0 });
      await pool.query("update ticketing.outbox set status = 'PENDING', completed_at = null, next_attempt_at = now() where order_id = $1 and kind = 'SETTLE_ORDER'", [order.id]);
      await payments.drainOutbox({ orderId: order.id });
      await payments.drainOutbox({ orderId: order.id, now: new Date(Date.now() + 3_600_000) });
      assert.equal(await count("select count(*)::int as n from ticketing.outbox where order_id = $1 and kind = 'ISSUE_TICKETS'", [order.id]), 1);
      assert.equal(await ticketCount(order.id), 1);
    });
  });

  describe("what PostgreSQL refuses on its own", () => {
    async function issued(m, options) {
      const { order, event } = await paidOrder(m, options);
      await tickets.issueForOrder({ orderId: order.id });
      const { rows } = await pool.query("select * from ticketing.tickets where order_id = $1 order by ordinal", [order.id]);
      return { order, event, rows };
    }

    it("refuses a second ticket for the same order line", async () => {
      const { order, rows } = await issued(member(), { quantity: 1, requestedPoints: 0 });
      const t = rows[0];
      await assert.rejects(pool.query(`insert into ticketing.tickets
          (id, order_id, ordinal, event_id, member_ref, trust_domain, key_id, credential)
        values ($1, $2, 1, $3, $4, 'DEVELOPMENT', $5, $6)`,
      [randomUUID(), order.id, t.event_id, t.member_ref, t.key_id, t.credential.replace(/.$/, "A")]),
      (e) => e.code === "23505");
    });

    it("refuses a ticket for a line the order does not have", async () => {
      const { order, rows } = await issued(member(), { quantity: 1, requestedPoints: 0 });
      const t = rows[0];
      await assert.rejects(pool.query(`insert into ticketing.tickets
          (id, order_id, ordinal, event_id, member_ref, trust_domain, key_id, credential)
        values ($1, $2, 2, $3, $4, 'DEVELOPMENT', $5, $6)`,
      [randomUUID(), order.id, t.event_id, t.member_ref, t.key_id, t.credential]), (e) => e.code === "23503");
    });

    it("refuses to change or delete an issued ticket, issuance or key", async () => {
      const { order, rows } = await issued(member(), { quantity: 1, requestedPoints: 0 });
      await assert.rejects(pool.query("update ticketing.tickets set member_ref = 'dev:thief' where id = $1", [rows[0].id]), /immutable/);
      await assert.rejects(pool.query("delete from ticketing.tickets where id = $1", [rows[0].id]), /immutable/);
      await assert.rejects(pool.query("delete from ticketing.ticket_issuances where order_id = $1", [order.id]), /immutable/);
      await assert.rejects(pool.query("update ticketing.ticket_signing_keys set trust_domain = 'DEVELOPMENT' where key_id = $1", [rows[0].key_id]), /immutable/);
      await assert.rejects(pool.query("update ticketing.orders set fulfilment_status = 'PENDING' where id = $1", [order.id]), /cannot return/);
    });

    it("refuses an issuance for a development-settled order even when written directly", async () => {
      const m = member();
      const { order } = await reserved(m, { quantity: 1, requestedPoints: 0 });
      await orders.markPaid(order.id, m, "development-settlement", { requestId: "t" });
      await tickets.registerSigningKey();
      const fake = await pool.query(`
        insert into ticketing.payment_intents (order_id, provider, provider_intent_id, amount_pence, status, amount_received_pence)
        values ($1, 'DEVELOPMENT', $2, $3, 'FAILED', null) returning id`, [order.id, `pi_fake_${randomUUID()}`, order.payablePence]);
      await assert.rejects(pool.query(`
        insert into ticketing.ticket_issuances (order_id, payment_intent_id, points_redeemed, trust_domain, key_id, ticket_count)
        values ($1, $2, 0, 'DEVELOPMENT', $3, 1)`, [order.id, fake.rows[0].id, signer.keyId]), /SUCCEEDED payment/);
    });

    it("refuses an under-paid succeeded payment, a partial issuance and an unconfirmed redemption", async () => {
      const m = member();
      const { order } = await paidOrder(m);
      await tickets.registerSigningKey();
      const intent = (await pool.query("select id from ticketing.payment_intents where order_id = $1 and status = 'SUCCEEDED'", [order.id])).rows[0];

      await assert.rejects(pool.query(`insert into ticketing.ticket_issuances
          (order_id, payment_intent_id, points_redemption_ref, points_redeemed, trust_domain, key_id, ticket_count)
        values ($1, $2, null, 0, 'DEVELOPMENT', $3, 3)`, [order.id, intent.id, signer.keyId]), /confirmed redemption/);
      await assert.rejects(pool.query(`insert into ticketing.ticket_issuances
          (order_id, payment_intent_id, points_redemption_ref, points_redeemed, trust_domain, key_id, ticket_count)
        values ($1, $2, $3, 1200, 'DEVELOPMENT', $4, 2)`, [order.id, intent.id, order.pointsHoldRef, signer.keyId]), /every ticket/);

      // Correct header, but no tickets: refused at COMMIT by the deferred check.
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query(`insert into ticketing.ticket_issuances
            (order_id, payment_intent_id, points_redemption_ref, points_redeemed, trust_domain, key_id, ticket_count)
          values ($1, $2, $3, 1200, 'DEVELOPMENT', $4, 3)`, [order.id, intent.id, order.pointsHoldRef, signer.keyId]);
        await assert.rejects(client.query("commit"), /has 0 tickets, expected 3/);
      } finally {
        await client.query("rollback").catch(() => {});
        client.release();
      }
      assert.equal(await ticketCount(order.id), 0);
    });

    it("refuses fulfilment ISSUED without an issuance, and a private key in the key table", async () => {
      const m = member();
      const { order } = await paidOrder(m, { quantity: 1, requestedPoints: 0 });
      await assert.rejects(pool.query("update ticketing.orders set fulfilment_status = 'ISSUED' where id = $1", [order.id]), /together with an issuance/);
      const privateJwk = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ format: "jwk" });
      await assert.rejects(pool.query(`insert into ticketing.ticket_signing_keys (key_id, trust_domain, algorithm, public_key_jwk)
        values ('dev-00000000000000ff', 'DEVELOPMENT', 'ES256', $1)`, [JSON.stringify(privateJwk)]), /signing_key_public_only/);
      await assert.rejects(pool.query(`insert into ticketing.ticket_signing_keys (key_id, trust_domain, algorithm, public_key_jwk)
        values ('dev-00000000000000fe', 'PRODUCTION', 'ES256', $1)`, [JSON.stringify(signer.publicJwk)]), /signing_key_id_shape/);
    });

    it("grants no role UPDATE or DELETE on tickets, issuances or keys", async () => {
      for (const role of ["ticketing_api", "ticketing_worker", "ticketing_readonly"]) {
        for (const table of ["ticketing.tickets", "ticketing.ticket_issuances", "ticketing.ticket_signing_keys"]) {
          for (const verb of ["UPDATE", "DELETE"]) {
            const { rows } = await pool.query("select has_table_privilege($1, $2, $3) as ok", [role, table, verb]);
            assert.equal(rows[0].ok, false, `${role} ${verb} ${table}`);
          }
        }
      }
    });
  });

  describe("My tickets ownership", () => {
    it("shows an order's tickets to its owner and nobody else", async () => {
      const owner = member();
      const stranger = member();
      const { order } = await paidOrder(owner, { quantity: 2, requestedPoints: 0 });
      await tickets.issueForOrder({ orderId: order.id });

      assert.equal((await tickets.getForOrder(order.id, owner)).tickets.length, 2);
      await assert.rejects(tickets.getForOrder(order.id, stranger), (e) => e.httpStatus === 404);
      await assert.rejects(tickets.getForOrder(randomUUID(), owner), (e) => e.httpStatus === 404);
      assert.deepEqual(await tickets.listForMember(stranger), []);
      const mine = await tickets.listForMember(owner);
      assert.equal(mine.length, 1);
      assert.equal(mine[0].orderId, order.id);
      assert.equal(mine[0].tickets.length, 2);
    });

    it("enforces the same over HTTP, with no credential in a refusal", async () => {
      const owner = member();
      const stranger = member();
      const { event, order } = await paidOrder(owner, { quantity: 1, requestedPoints: 0 });
      await tickets.issueForOrder({ orderId: order.id });
      const staffToken = "t".repeat(32);
      const server = createHttpServer({
        pool,
        authorizer: createDevelopmentAuthorizer({ NODE_ENV: "test", EVENTS_DEV_STAFF_AUTH: "true", EVENTS_DEV_STAFF_TOKEN: staffToken }),
        memberAuthorizer: createDevelopmentMemberAuthorizer({ NODE_ENV: "test", EVENTS_DEV_MEMBER_AUTH: "true" }),
        rewards, paymentProvider: provider, webhookSecret: SECRET, ticketSigner: signer, ticketMailer: mailer,
        env: { NODE_ENV: "test" },
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const base = `http://127.0.0.1:${server.address().port}`;
      try {
        const as = (ref) => ({ headers: { "x-accqui-member-ref": ref } });
        const own = await fetch(`${base}/v1/orders/${order.id}/tickets`, as(owner));
        assert.equal(own.status, 200);
        const body = await own.json();
        assert.equal(body.tickets.length, 1);
        assert.equal(own.headers.get("cache-control"), "private, no-store");

        const other = await fetch(`${base}/v1/orders/${order.id}/tickets`, as(stranger));
        assert.equal(other.status, 404);
        assert.equal((await other.text()).includes("ACQT1"), false);

        const anon = await fetch(`${base}/v1/orders/${order.id}/tickets`);
        assert.equal(anon.status, 401);

        const list = await (await fetch(`${base}/v1/me/tickets`, as(stranger))).json();
        assert.deepEqual(list.items, []);

        const keys = await (await fetch(`${base}/v1/ticket-verification-keys`)).json();
        assert.equal(keys.trustDomain, "DEVELOPMENT");
        assert.ok(keys.keys.some((k) => k.keyId === signer.keyId));
        assert.equal(JSON.stringify(keys).includes('"d"'), false, "no private key member is ever served");

        const verify = (credential, eventId, token = staffToken) => fetch(`${base}/v1/staff/tickets/verify`, {
          method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ credential, eventId }) });
        const good = await (await verify(body.tickets[0].credential, event.id)).json();
        assert.equal(good.ok, true);
        assert.match(good.admission, /NOT DECIDED/);
        const wrong = await (await verify(body.tickets[0].credential, randomUUID())).json();
        assert.equal(wrong.reason, "wrong_event");
        assert.equal((await verify(body.tickets[0].credential, event.id, "x".repeat(32))).status, 403);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });
  });

  describe("delivery", () => {
    it("captures one message after issuance, without credentials in it, and never re-issues", async () => {
      const m = member();
      const { order } = await paidOrder(m, { quantity: 2, requestedPoints: 0 });
      await payments.drainOutbox({ orderId: order.id });            // issue
      await payments.drainOutbox({ orderId: order.id });            // deliver
      const { rows } = await pool.query("select status, attempts, adapter from ticketing.ticket_deliveries where order_id = $1", [order.id]);
      assert.deepEqual(rows[0], { status: "CAPTURED", attempts: 1, adapter: "development-capture" });
      const html = readFileSync(join(mailDir, `${order.id}.html`), "utf8");
      assert.match(html, /NOT sent/);
      assert.equal(html.includes("ACQT1"), false, "a forwarded email is not a set of tickets");
      const before = (await tickets.getForOrder(order.id, m)).tickets.map((t) => t.id);
      assert.equal((await tickets.deliver({ orderId: order.id })).status, "already_delivered");
      assert.deepEqual((await tickets.getForOrder(order.id, m)).tickets.map((t) => t.id), before);
    });

    it("keeps entitlement when delivery fails, retries, and never reissues", async () => {
      const m = member();
      const { order } = await paidOrder(m, { quantity: 2, requestedPoints: 0 });
      const failingDir = mkdtempSync(join(tmpdir(), "accqui-mail-fail-"));
      const failing = new TicketsRepository(pool, { signer, rewards,
        mailer: createDevelopmentMailCapture({ directory: failingDir, failEveryAttempt: true }) });
      const failingQueue = new PaymentsRepository(pool, {
        provider, webhookSecret: SECRET, orders, rewards, tickets: failing, env: { NODE_ENV: "test" } });

      await failingQueue.drainOutbox({ orderId: order.id });        // issue: done
      const delivery = await failingQueue.drainOutbox({ orderId: order.id });
      assert.ok(delivery.some((p) => p.kind === "DELIVER_TICKETS" && p.outcome === "retry"));
      const issuedIds = (await tickets.getForOrder(order.id, m)).tickets.map((t) => t.id);
      assert.equal(issuedIds.length, 2, "tickets exist although delivery failed");
      assert.equal((await orders.get(order.id, m)).fulfilmentStatus, "ISSUED");
      const failed = (await pool.query("select status, attempts, last_error from ticketing.ticket_deliveries where order_id = $1", [order.id])).rows[0];
      assert.equal(failed.status, "PENDING");
      assert.equal(failed.attempts, 1);
      assert.match(failed.last_error, /told to fail/);
      assert.equal(existsSync(join(failingDir, `${order.id}.html`)), false);

      // Abandoning the delivery marks it FAILED and still touches no ticket.
      await pool.query("update ticketing.outbox set attempts = 11, next_attempt_at = now() where order_id = $1 and kind = 'DELIVER_TICKETS'", [order.id]);
      const abandoned = await failingQueue.drainOutbox({ orderId: order.id });
      assert.ok(abandoned.some((p) => p.kind === "DELIVER_TICKETS" && p.outcome === "abandoned"));
      assert.equal((await pool.query("select status from ticketing.ticket_deliveries where order_id = $1", [order.id])).rows[0].status, "FAILED");
      assert.deepEqual((await tickets.getForOrder(order.id, m)).tickets.map((t) => t.id), issuedIds);
      assert.equal(await ticketCount(order.id), 2);
    });
  });
});
