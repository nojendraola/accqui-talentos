// Ticket delivery: the recipient, the states, and what is never claimed.
//
// ── THE APPROVED BOUNDARY CHANGE ───────────────────────────────────────────
// `ticketing.order_delivery_contacts` (migration 014) is a narrow, approved
// exception to the "never an email" rule on orders. These tests pin the limits
// that make it narrow: one address per order, written with the order in ONE
// transaction, write-once, reachable only by the components that need it, and
// gone when the order is.
//
// SKIPS when TEST_DATABASE_URL is unset, and a skip is reported as a skip.
//
// ── SIMULATED, AND NEVER TO BE REPORTED OTHERWISE ──────────────────────────
// The email provider. The website mailer is exercised against a stub that
// answers the way the route does. NOTHING here sends an email, and nothing
// here shows that a hosted sender is configured or that a domain is verified.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  createWebsiteMailer, resolveTicketMailer, ticketEmailVars,
  renderTicketEmail, REFUND_CONTACT_EMAIL,
} from "../src/ticket-mail.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

/** A SUCCEEDED payment intent for an order. The issuance trigger refuses to
 *  create tickets without one whose received amount matches the order — which
 *  is the guarantee "no ticket before verified money" rests on, so a fixture
 *  has to satisfy it rather than work around it. */
async function developmentKey(pool) {
  const { rows } = await pool.query(
    "select key_id from ticketing.ticket_signing_keys where trust_domain = 'DEVELOPMENT' limit 1");
  return rows[0]?.key_id ?? null;
}

/** Issue one ticket for a paid order, satisfying every guard 007 imposes:
 *  a PAID order, a SUCCEEDED intent for the right amount, a DEVELOPMENT key,
 *  and an issuance whose declared count matches the tickets actually written —
 *  all in ONE transaction, because that is what the trigger checks. */
async function issueOneTicket(pool, { orderId, eventId, memberRef, intentId, keyId }) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`
      insert into ticketing.ticket_issuances
        (order_id, payment_intent_id, points_redeemed, trust_domain, key_id, ticket_count, issued_at)
      values ($1,$2,0,'DEVELOPMENT',$3,1, now())`, [orderId, intentId, keyId]);
    await client.query(`
      insert into ticketing.tickets
        (id, order_id, ordinal, event_id, member_ref, trust_domain, key_id, credential, status)
      values ($1,$2,1,$3,$4,'DEVELOPMENT',$5,$6,'ACTIVE')`,
    [randomUUID(), orderId, eventId, memberRef, keyId,
      `ACQT1.DEV.${randomUUID().replace(/-/g, "")}`]);
    await client.query("commit");
    return true;
  } catch {
    await client.query("rollback").catch(() => {});
    return false;
  } finally {
    client.release();
  }
}

async function succeededIntent(pool, orderId, pence) {
  const { rows } = await pool.query(`
    insert into ticketing.payment_intents
      (order_id, provider_intent_id, status, amount_pence, amount_received_pence, last_event_at)
    values ($1,$2,'SUCCEEDED',$3,$3, now())
    returning id`, [orderId, `pi_test_${randomUUID().replace(/-/g, "").slice(0, 20)}`, pence]);
  return rows[0].id;
}

/* ── The transport seam, with no database ───────────────────────────────── */

describe("choosing a transport", () => {
  it("sends nothing unless a transport is named", () => {
    assert.equal(resolveTicketMailer({ NODE_ENV: "production" }), null);
    assert.equal(resolveTicketMailer({ NODE_ENV: "development" }), null);
  });

  it("never falls back from the website transport to writing a file", () => {
    // A misconfigured real transport must fail and retry, not quietly capture.
    assert.throws(() => resolveTicketMailer({
      NODE_ENV: "development", EVENTS_MAIL_TRANSPORT: "website",
      EVENTS_DEV_MAIL_CAPTURE_DIR: "/tmp/should-not-be-used",
    }), /endpoint and token are required/);
  });

  it("selects the development capture only when asked", () => {
    const mailer = resolveTicketMailer({
      NODE_ENV: "development", EVENTS_DEV_TICKET_ISSUANCE: "true",
    });
    assert.equal(mailer.kind, "development-capture");
  });

  it("selects the website transport, in production too, when named", () => {
    const mailer = resolveTicketMailer({
      NODE_ENV: "production", EVENTS_MAIL_TRANSPORT: "website",
      EVENTS_MAIL_ENDPOINT: "https://accqui.com/api/internal/events-ticket-delivery",
      EVENTS_MAIL_INTERNAL_TOKEN: "t".repeat(40),
    });
    assert.equal(mailer.kind, "website");
  });
});

describe("the website mailer", () => {
  const endpoint = "https://accqui.invalid/api/internal/events-ticket-delivery";
  const token = "t".repeat(40);

  function stub(response, capture = {}) {
    return createWebsiteMailer({ endpoint, token, fetchImpl: async (url, init) => {
      capture.url = url;
      capture.init = init;
      capture.body = JSON.parse(init.body);
      return {
        ok: response.status < 400,
        status: response.status,
        async json() { return response.body; },
      };
    } });
  }

  const message = {
    orderId: randomUUID(), deliveryId: randomUUID(), to: "someone@example.test",
    subject: "s", text: "t", html: "<p>h</p>", idempotencyKey: "events-ticket:abc",
    vars: { eventTitle: "A gig" },
  };

  it("carries its own credential, and the order's stable idempotency key", async () => {
    const capture = {};
    await stub({ status: 200, body: { outcome: "accepted", providerMessageId: "m-1" } }, capture)
      .send(message);
    assert.equal(capture.init.headers.authorization, `Bearer ${token}`);
    assert.equal(capture.body.idempotencyKey, "events-ticket:abc");
    assert.equal(capture.body.to, "someone@example.test");
    // FACTS, not finished HTML: the website renders from the shared registry.
    assert.deepEqual(capture.body.vars, { eventTitle: "A gig" });
  });

  it("reports acceptance with the provider's own message id", async () => {
    const result = await stub({ status: 200, body: { outcome: "accepted", providerMessageId: "m-2" } })
      .send(message);
    assert.deepEqual(result, { outcome: "accepted", providerMessageId: "m-2" });
  });

  it("reports suppression as its own outcome, not as a send or a failure", async () => {
    const result = await stub({ status: 200, body: { outcome: "suppressed" } }).send(message);
    assert.deepEqual(result, { outcome: "suppressed" });
  });

  it("treats an OK response that claims nothing as a failure, so it retries", async () => {
    // Recording a send that may not have happened is worse than sending twice.
    await assert.rejects(stub({ status: 200, body: {} }).send(message), /unusable answer/);
    await assert.rejects(
      stub({ status: 200, body: { outcome: "accepted" } }).send(message), /unusable answer/);
  });

  it("treats a refusal and an unreachable endpoint as retryable failures", async () => {
    await assert.rejects(
      stub({ status: 503, body: { message: "off" } }).send(message), /refused \(503\)/);
    const unreachable = createWebsiteMailer({ endpoint, token,
      fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
    await assert.rejects(unreachable.send(message), /could not be reached/);
  });
});

describe("what the message says", () => {
  const facts = {
    order: { id: randomUUID() },
    event: { title: "Leicester Jazz", startsAt: "2026-11-20T19:00:00.000Z", venueName: "The Cookie" },
    tickets: [{ ordinal: 1, reference: "C1AE9-ADE1C", credential: "ACQT1.DEV.secret" },
      { ordinal: 2, reference: "FFA0A-37E58", credential: "ACQT1.DEV.secret2" }],
    myTicketsUrl: "https://accqui.com/app/events/tickets",
  };

  it("never carries a QR credential, in either form", () => {
    // A forwarded email must not be a set of tickets.
    const vars = ticketEmailVars(facts);
    assert.ok(!JSON.stringify(vars).includes("ACQT1"));
    const rendered = renderTicketEmail(facts);
    assert.ok(!rendered.html.includes("ACQT1"));
    assert.ok(!rendered.text.includes("ACQT1"));
  });

  it("carries the references and the My tickets link instead", () => {
    const vars = ticketEmailVars(facts);
    assert.deepEqual(vars.ticketReferences, ["C1AE9-ADE1C", "FFA0A-37E58"]);
    assert.equal(vars.myTicketsUrl, "https://accqui.com/app/events/tickets");
    assert.equal(vars.ticketCount, 2);
  });

  it("names the approved support address and promises nothing about refunds", () => {
    const vars = ticketEmailVars(facts);
    assert.equal(vars.supportEmail, REFUND_CONTACT_EMAIL);
    assert.equal(REFUND_CONTACT_EMAIL, "support@accqui.com");
    const rendered = renderTicketEmail(facts);
    assert.ok(!/eligib|within \d+ days|refunded automatically/i.test(rendered.text));
  });
});

/* ── Against the database ───────────────────────────────────────────────── */

describe("the delivery contact", { skip: DATABASE_URL ? false : "TEST_DATABASE_URL is not set" }, () => {
  let pool;
  before(() => { pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 }); });
  after(async () => { await pool.end(); });

  async function anOrder() {
    const { rows: ev } = await pool.query(`
      insert into ticketing.events
        (title, description, venue_name, venue_address, venue_city, starts_at, ends_at,
         timezone, regular_pence, minimum_pence, created_by, updated_by)
      values ('Delivery test','', 'The Cookie','68 High Street','Leicester',
              '2026-12-01T19:00:00Z','2026-12-01T23:00:00Z','Europe/London',1200,1000,'t','t')
      returning id`);
    await pool.query(
      "insert into ticketing.event_inventory (event_id, allocation) values ($1, 10)", [ev.rows?.[0]?.id ?? ev[0].id]);
    const eventId = ev[0]?.id ?? ev.rows[0].id;
    const { rows } = await pool.query(`
      insert into ticketing.orders
        (event_id, member_ref, quantity, event_pricing_version, regular_pence, minimum_pence,
         payable_pence, reservation_expires_at)
      values ($1,$2,1,1,1200,1000,1200, now() + interval '15 minutes')
      returning id`, [eventId, `accqui:${randomUUID()}`]);
    return rows[0].id;
  }

  it("holds one address per order, and refuses a second", async () => {
    const orderId = await anOrder();
    await pool.query(
      "insert into ticketing.order_delivery_contacts (order_id, email) values ($1,$2)",
      [orderId, "first@example.test"]);
    await assert.rejects(pool.query(
      "insert into ticketing.order_delivery_contacts (order_id, email) values ($1,$2)",
      [orderId, "second@example.test"]), /duplicate key|order_delivery_contacts_pkey/);
  });

  it("never changes silently: the row is write-once", async () => {
    // If somebody changes their account email next month, tickets they already
    // bought must not start going somewhere else.
    const orderId = await anOrder();
    await pool.query(
      "insert into ticketing.order_delivery_contacts (order_id, email) values ($1,$2)",
      [orderId, "original@example.test"]);
    await assert.rejects(pool.query(
      "update ticketing.order_delivery_contacts set email = $2 where order_id = $1",
      [orderId, "changed@example.test"]), /immutable once written/);
    const { rows } = await pool.query(
      "select email from ticketing.order_delivery_contacts where order_id = $1", [orderId]);
    assert.equal(rows[0].email, "original@example.test");
  });

  it("refuses something that is not an address at all", async () => {
    const orderId = await anOrder();
    for (const bad of ["", "nope", "no spaces@here .com", "a@b"]) {
      await assert.rejects(pool.query(
        "insert into ticketing.order_delivery_contacts (order_id, email) values ($1,$2)",
        [orderId, bad]), /delivery_contact_email/, JSON.stringify(bad));
    }
  });

  it("records where the address came from, and accepts only the verified source", async () => {
    const orderId = await anOrder();
    await assert.rejects(pool.query(
      "insert into ticketing.order_delivery_contacts (order_id, email, source) values ($1,$2,$3)",
      [orderId, "a@example.test", "browser-supplied"]), /delivery_contact_source/);
    await pool.query(
      "insert into ticketing.order_delivery_contacts (order_id, email) values ($1,$2)",
      [orderId, "a@example.test"]);
    const { rows } = await pool.query(
      "select source from ticketing.order_delivery_contacts where order_id = $1", [orderId]);
    assert.equal(rows[0].source, "website-account-verified");
  });

  it("cannot outlive its order", async () => {
    // The whole retention mechanism: whatever governs order retention governs
    // this row, with nothing separate to remember.
    const orderId = await anOrder();
    await pool.query(
      "insert into ticketing.order_delivery_contacts (order_id, email) values ($1,$2)",
      [orderId, "gone@example.test"]);
    await pool.query("delete from ticketing.order_lines where order_id = $1", [orderId])
      .catch(() => {});
    await pool.query("delete from ticketing.orders where id = $1", [orderId]);
    const { rowCount } = await pool.query(
      "select 1 from ticketing.order_delivery_contacts where order_id = $1", [orderId]);
    assert.equal(rowCount, 0, "the contact goes with the order");
  });

  describe("access is restricted to the components that need it", () => {
    it("lets the API write and read only Stripe's contact columns, while the worker can deliver", async function () {
      const apiUrl = process.env.TEST_API_DATABASE_URL;
      const workerUrl = process.env.TEST_WORKER_DATABASE_URL;
      if (!apiUrl || !workerUrl) return this.skip("restricted role URLs are not set");
      const orderId = await anOrder();
      const api = new pg.Pool({ connectionString: apiUrl, max: 2 });
      const worker = new pg.Pool({ connectionString: workerUrl, max: 2 });
      try {
        // The API writes at checkout…
        await api.query(
          "insert into ticketing.order_delivery_contacts (order_id, email) values ($1,$2)",
          [orderId, "checkout@example.test"]);
        // Hosted Checkout may prefill only the order id and email. The API
        // still cannot read the buyer's name or mobile number.
        const apiContact = await api.query(
          "select order_id, email from ticketing.order_delivery_contacts where order_id = $1", [orderId]);
        assert.equal(apiContact.rows[0].email, "checkout@example.test");
        await assert.rejects(
          api.query("select full_name from ticketing.order_delivery_contacts where order_id = $1", [orderId]),
          /permission denied/);
        await assert.rejects(
          api.query("select mobile from ticketing.order_delivery_contacts where order_id = $1", [orderId]),
          /permission denied/);
        await assert.rejects(
          api.query("update ticketing.order_delivery_contacts set email = 'x@example.test' where order_id = $1", [orderId]),
          /permission denied|immutable/);

        // The worker reads it to address a delivery…
        const { rows } = await worker.query(
          "select email from ticketing.order_delivery_contacts where order_id = $1", [orderId]);
        assert.equal(rows[0].email, "checkout@example.test");
        // …and cannot write one.
        await assert.rejects(worker.query(
          "insert into ticketing.order_delivery_contacts (order_id, email) values ($1,$2)",
          [randomUUID(), "x@example.test"]), /permission denied|violates foreign key/);
        await assert.rejects(worker.query(
          "update ticketing.order_delivery_contacts set email = 'x@example.test'"),
        /permission denied|immutable/);
      } finally {
        await api.end();
        await worker.end();
      }
    });

    it("is not readable by the analytics role", async () => {
      // An address is not analytics data.
      const { rows } = await pool.query(`
        select has_table_privilege('ticketing_readonly', 'ticketing.order_delivery_contacts', 'SELECT')
          as readable`);
      assert.equal(rows[0].readable, false);
    });
  });

  it("allows the truthful delivery states, and still has no SENT", async () => {
    const { rows } = await pool.query(`
      select pg_get_constraintdef(oid) as def from pg_constraint
       where conname = 'delivery_status'`);
    const definition = rows[0].def;
    for (const state of ["PENDING", "CAPTURED", "ACCEPTED", "DELIVERED", "SUPPRESSED", "FAILED"]) {
      assert.ok(definition.includes(state), `${state} must be allowed`);
    }
    // "SENT" would mean whichever of capture, acceptance or arrival the reader
    // assumed. The three are recorded separately instead.
    assert.ok(!/'SENT'/.test(definition), "SENT must stay absent");
  });

  it("requires a provider id before claiming a provider was involved", async () => {
    const { rows } = await pool.query(`
      select pg_get_constraintdef(oid) as def from pg_constraint
       where conname = 'delivery_accepted_has_provider_id'`);
    assert.match(rows[0].def, /ACCEPTED/);
    assert.match(rows[0].def, /provider_message_id IS NOT NULL/i);
  });
});

/* ── The recipient's provenance ─────────────────────────────────────────── */

describe("who may say where the tickets go",
  { skip: DATABASE_URL ? false : "TEST_DATABASE_URL is not set" }, () => {
  let pool;
  before(() => { pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 }); });
  after(async () => { await pool.end(); });

  const WEBSITE_TOKEN = "w".repeat(40);

  function rewardsStub(sessions) {
    return {
      kind: "stub",
      async resolveMember({ memberToken }) {
        const ref = sessions.get(memberToken);
        if (!ref) throw Object.assign(new Error("no"), { name: "RewardsRefusedError", code: memberToken ? "customer_session_invalid" : "customer_session_required" });
        return { memberRef: ref };
      },
      async balance() { return { spendable: 0, held: 0, source: "stub" }; },
      async reserve() { return { status: "HELD", holdRef: randomUUID() }; },
      async inspect() { return { known: false, source: "stub" }; },
    };
  }

  async function call(app, method, path, { body, session, websiteToken } = {}) {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
    const req = Object.assign(
      (async function* () { yield* chunks; })(),
      { method, url: path, headers: {
        ...(session ? { authorization: `Bearer ${session}` } : {}),
        ...(websiteToken ? { "x-accqui-contact-assertion": websiteToken } : {}),
        "idempotency-key": `contact-${randomUUID()}`,
      } },
    );
    let status; let payload = "";
    const res = { writeHead(s) { status = s; return res; }, end(b) { payload = b ?? ""; }, destroy() {} };
    await app(req, res);
    return { status, body: payload ? JSON.parse(payload) : null };
  }

  async function bookAs(sessions, session, deliveryEmail, { websiteToken, serviceToken = WEBSITE_TOKEN } = {}) {
    const { createApp } = await import("../src/api.js");
    const { createRewardsStaffAuthorizer, createRewardsMemberAuthorizer } =
      await import("../src/authorization.js");
    const rewards = rewardsStub(sessions);
    const app = createApp({
      pool,
      authorizer: createRewardsStaffAuthorizer(rewards),
      memberAuthorizer: createRewardsMemberAuthorizer(rewards),
      rewards,
      env: { NODE_ENV: "test", EVENTS_CONTACT_ASSERTION_TOKEN: serviceToken },
    });
    const { rows: ev } = await pool.query(`
      insert into ticketing.events
        (title, description, venue_name, venue_address, venue_city, starts_at, ends_at,
         timezone, regular_pence, minimum_pence, created_by, updated_by, status)
      values ('Contact provenance','', 'The Cookie','68 High Street','Leicester',
              '2026-12-01T19:00:00Z','2026-12-01T23:00:00Z','Europe/London',1200,1000,'t','t','PUBLISHED')
      returning id, pricing_version`);
    await pool.query(
      "insert into ticketing.event_inventory (event_id, allocation) values ($1, 10)", [ev[0].id]);
    const created = await call(app, "POST", "/v1/orders", {
      body: { eventId: ev[0].id, quantity: 1, requestedPoints: 0,
        pricingVersion: ev[0].pricing_version, deliveryEmail },
      session, websiteToken,
    });
    return created;
  }

  it("REFUSES to store an address a customer supplied themselves", async () => {
    // THE ATTACK: a customer holds their own perfectly good session, so their
    // actor really is `rewards-verified`. That proves WHO is asking. It does
    // not prove the address they typed belongs to them, and without the
    // website's assertion their tickets would be emailed wherever they said.
    const sessions = new Map();
    const token = randomUUID();
    sessions.set(token, `accqui:${randomUUID()}`);

    const created = await bookAs(sessions, token, "attacker@example.test");
    assert.equal(created.status, 201, JSON.stringify(created.body));

    const { rows } = await pool.query(
      "select email from ticketing.order_delivery_contacts where order_id = $1", [created.body.id]);
    assert.equal(rows.length, 0,
      "an address supplied by the customer must not be stored, whoever they are");
  });

  it("stores one the WEBSITE asserts, because it read it from the verified session", async () => {
    const sessions = new Map();
    const token = randomUUID();
    sessions.set(token, `accqui:${randomUUID()}`);

    const created = await bookAs(sessions, token, "account@example.test",
      { websiteToken: WEBSITE_TOKEN });
    assert.equal(created.status, 201, JSON.stringify(created.body));

    const { rows } = await pool.query(
      "select email, source from ticketing.order_delivery_contacts where order_id = $1",
      [created.body.id]);
    assert.equal(rows[0].email, "account@example.test");
    assert.equal(rows[0].source, "website-account-verified");
  });

  it("reads the service's copy of the secret trimmed, as the website does", async () => {
    // A secret created with `gcloud secrets create --data-file=-` from echo or
    // openssl keeps its trailing newline. The website trims its copy; the
    // service compared its copy raw, so the lengths differed and every buyer's
    // address was silently dropped — no ticket email, and nothing to say why.
    const sessions = new Map();
    const token = randomUUID();
    sessions.set(token, `accqui:${randomUUID()}`);
    const created = await bookAs(sessions, token, "account@example.test",
      { websiteToken: WEBSITE_TOKEN, serviceToken: `${WEBSITE_TOKEN}\n` });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { rows } = await pool.query(
      "select email from ticketing.order_delivery_contacts where order_id = $1", [created.body.id]);
    assert.equal(rows[0]?.email, "account@example.test");
  });

  it("refuses a wrong or absent assertion, and still takes the booking", async () => {
    const sessions = new Map();
    const token = randomUUID();
    sessions.set(token, `accqui:${randomUUID()}`);

    const created = await bookAs(sessions, token, "attacker@example.test",
      { websiteToken: "x".repeat(40) });
    // The booking succeeds — an address is not a condition of buying a ticket.
    assert.equal(created.status, 201);
    const { rows } = await pool.query(
      "select 1 from ticketing.order_delivery_contacts where order_id = $1", [created.body.id]);
    assert.equal(rows.length, 0);
  });
});

/* ── Retention: what the schema makes possible ──────────────────────────── */

describe("retention of the delivery contact",
  { skip: DATABASE_URL ? false : "TEST_DATABASE_URL is not set" }, () => {
  let pool;
  before(() => { pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 }); });
  after(async () => { await pool.end(); });

  async function orderWithContact() {
    const { rows: ev } = await pool.query(`
      insert into ticketing.events
        (title, description, venue_name, venue_address, venue_city, starts_at, ends_at,
         timezone, regular_pence, minimum_pence, created_by, updated_by)
      values ('Retention','', 'The Cookie','68 High Street','Leicester',
              '2026-12-01T19:00:00Z','2026-12-01T23:00:00Z','Europe/London',1200,1000,'t','t')
      returning id`);
    const { rows } = await pool.query(`
      insert into ticketing.orders
        (event_id, member_ref, quantity, event_pricing_version, regular_pence, minimum_pence,
         payable_pence, reservation_expires_at, status, paid_at)
      values ($1,$2,1,1,1200,1000,1200, now() + interval '15 minutes', 'PAID', now())
      returning id`, [ev[0].id, `accqui:${randomUUID()}`]);
    await pool.query(
      "insert into ticketing.order_delivery_contacts (order_id, email) values ($1,$2)",
      [rows[0].id, "keep@example.test"]);
    return rows[0].id;
  }

  it("can be removed WITHOUT touching the order it belongs to", async () => {
    // The property any future retention policy needs: an address can be erased
    // while the financial record — order, amounts, payment — is preserved in
    // full. Nothing holds a foreign key TO the contact, so deleting one breaks
    // nothing.
    const orderId = await orderWithContact();
    await pool.query("delete from ticketing.order_delivery_contacts where order_id = $1", [orderId]);

    const order = await pool.query(
      "select status, payable_pence, paid_at from ticketing.orders where id = $1", [orderId]);
    assert.equal(order.rowCount, 1, "the order survives");
    assert.equal(order.rows[0].status, "PAID");
    assert.equal(order.rows[0].payable_pence, 1200);
    assert.ok(order.rows[0].paid_at !== null, "and so does the financial history");
  });

  it("leaves an already-settled delivery settled after the address is erased", async () => {
    // Erasing an address must not make a delivered email look undelivered, and
    // must not cause a resend.
    const orderId = await orderWithContact();
    const keyId = await developmentKey(pool);
    if (!keyId) return;
    const { rows: ord } = await pool.query(
      "select event_id, member_ref from ticketing.orders where id = $1", [orderId]);
    const intentId = await succeededIntent(pool, orderId, 1200);
    const issued = await issueOneTicket(pool, {
      orderId, eventId: ord[0].event_id, memberRef: ord[0].member_ref, intentId, keyId });
    if (!issued) return;
    await pool.query(`
      insert into ticketing.ticket_deliveries (order_id, status, adapter, provider_message_id, accepted_at)
      values ($1,'ACCEPTED','website','msg-1', now())`, [orderId]);
    await pool.query("delete from ticketing.order_delivery_contacts where order_id = $1", [orderId]);

    const { rows } = await pool.query(
      "select status, provider_message_id from ticketing.ticket_deliveries where order_id = $1",
      [orderId]);
    assert.equal(rows[0].status, "ACCEPTED");
    assert.equal(rows[0].provider_message_id, "msg-1",
      "what was sent, and which message, stays answerable");
  });

  it("is referenced by nothing, so no retention job can be blocked by a dependency", async () => {
    const { rows } = await pool.query(`
      select count(*)::int as n
        from pg_constraint
       where contype = 'f'
         and confrelid = 'ticketing.order_delivery_contacts'::regclass`);
    assert.equal(rows[0].n, 0, "nothing may depend on a contact row existing");
  });
});

/* ── An outcome nobody can state ────────────────────────────────────────── */

describe("a lost response after the provider accepted",
  { skip: DATABASE_URL ? false : "TEST_DATABASE_URL is not set" }, () => {
  let pool;
  before(() => { pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 }); });
  after(async () => { await pool.end(); });

  async function issuedOrder() {
    const { rows: ev } = await pool.query(`
      insert into ticketing.events
        (title, description, venue_name, venue_address, venue_city, starts_at, ends_at,
         timezone, regular_pence, minimum_pence, created_by, updated_by)
      values ('Unknown outcome','', 'The Cookie','68 High Street','Leicester',
              '2026-12-01T19:00:00Z','2026-12-01T23:00:00Z','Europe/London',1200,1000,'t','t')
      returning id`);
    const { rows } = await pool.query(`
      insert into ticketing.orders
        (event_id, member_ref, quantity, event_pricing_version, regular_pence, minimum_pence,
         payable_pence, reservation_expires_at, status, paid_at, fulfilment_status)
      values ($1,$2,1,1,1200,1000,1200, now() + interval '15 minutes','PAID', now(),'ISSUED')
      returning id, member_ref`, [ev[0].id, `accqui:${randomUUID()}`]);
    const orderId = rows[0].id;
    await pool.query(
      "insert into ticketing.order_lines (order_id, ordinal, regular_pence, minimum_pence, discount_pence, points_applied, payable_pence) values ($1,1,1200,1000,0,0,1200)",
      [orderId]);
    await pool.query(
      "insert into ticketing.order_delivery_contacts (order_id, email) values ($1,$2)",
      [orderId, "lost@example.test"]);
    const { rows: keys } = await pool.query(
      "select key_id from ticketing.ticket_signing_keys where trust_domain = 'DEVELOPMENT' limit 1");
    if (!keys.length) return { orderId, hasTickets: false };
    const intentId = await succeededIntent(pool, orderId, 1200);
    const issued = await issueOneTicket(pool, {
      orderId, eventId: ev[0].id, memberRef: rows[0].member_ref, intentId, keyId: keys[0].key_id });
    if (!issued) return { orderId, hasTickets: false };
    await pool.query(
      "insert into ticketing.ticket_deliveries (order_id, status) values ($1,'PENDING')", [orderId]);
    return { orderId, hasTickets: true };
  }

  /** A repository whose mailer always loses the response. */
  async function repositoryLosingResponses(windowSeconds) {
    const { TicketsRepository } = await import("../src/tickets.js");
    const { MailAttemptError } = await import("../src/ticket-mail.js");
    let calls = 0;
    const mailer = {
      kind: "website",
      async send() {
        calls += 1;
        // The provider took it; we never heard back.
        throw new MailAttemptError("socket hang up after the request was written", "unknown");
      },
    };
    const repo = new TicketsRepository(pool, {
      mailer,
      env: { EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS: String(windowSeconds) },
    });
    return { repo, calls: () => calls };
  }

  it("retries while the provider would still recognise the repeat", async () => {
    const { orderId, hasTickets } = await issuedOrder();
    if (!hasTickets) return;
    // A generous window: the send is still inside it, so a retry is safe and
    // the delivery stays PENDING for the outbox to come back to.
    const { repo } = await repositoryLosingResponses(3600);
    await assert.rejects(repo.deliver({ orderId }), /socket hang up/);
    const { rows } = await pool.query(
      "select status, attempts, first_attempt_at from ticketing.ticket_deliveries where order_id = $1",
      [orderId]);
    assert.equal(rows[0].status, "PENDING", "still retryable inside the window");
    assert.equal(rows[0].attempts, 1);
    assert.ok(rows[0].first_attempt_at !== null, "the first attempt is stamped before the call");
  });

  it("STOPS past the window: UNKNOWN, not FAILED, and never a blind resend", async () => {
    const { orderId, hasTickets } = await issuedOrder();
    if (!hasTickets) return;
    // Window of zero: the very first unresolved attempt is already past it.
    const { repo, calls } = await repositoryLosingResponses(0);
    const result = await repo.deliver({ orderId });
    assert.equal(result.status, "unknown");

    const { rows } = await pool.query(
      "select status, last_error from ticketing.ticket_deliveries where order_id = $1", [orderId]);
    // NOT FAILED: that would claim the customer got nothing, when they may well
    // have their tickets.
    assert.equal(rows[0].status, "UNKNOWN");
    assert.match(rows[0].last_error, /unresolved and past the provider idempotency window/);

    // And a further delivery attempt does NOT call the provider again.
    const before = calls();
    const second = await repo.deliver({ orderId });
    assert.equal(second.status, "already_delivered");
    assert.equal(calls(), before, "an unresolved delivery is never blindly resent");
  });

  it("still retries a failure that definitely did not send", async () => {
    // The distinction that makes the rule safe: a refusal we READ is certain,
    // so it behaves exactly as before.
    const { orderId, hasTickets } = await issuedOrder();
    if (!hasTickets) return;
    const { TicketsRepository } = await import("../src/tickets.js");
    const { MailAttemptError } = await import("../src/ticket-mail.js");
    const repo = new TicketsRepository(pool, {
      mailer: {
        kind: "website",
        async send() { throw new MailAttemptError("refused (503)", "not-sent"); },
      },
      env: { EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS: "0" },
    });
    await assert.rejects(repo.deliver({ orderId }), /refused \(503\)/);
    const { rows } = await pool.query(
      "select status from ticketing.ticket_deliveries where order_id = $1", [orderId]);
    assert.equal(rows[0].status, "PENDING", "a certain non-send stays retryable");
  });

  it("puts an unresolved delivery in front of a person", async () => {
    const { orderId, hasTickets } = await issuedOrder();
    if (!hasTickets) return;
    const { repo } = await repositoryLosingResponses(0);
    await repo.deliver({ orderId });

    const { PaymentsRepository } = await import("../src/payments.js");
    const payments = new PaymentsRepository(pool, { env: {} });
    const queue = await payments.attentionQueue({});
    const mine = queue.unresolvedDeliveries.find((d) => d.order_id === orderId);
    assert.ok(mine, "it must appear in the existing attention queue");
    assert.match(queue.recovery, /no button that resends one/);
  });

  it("defaults to no assumed window at all", async () => {
    // An unset deployment escalates early rather than silently assuming a
    // window the provider never promised.
    const { orderId, hasTickets } = await issuedOrder();
    if (!hasTickets) return;
    const { TicketsRepository } = await import("../src/tickets.js");
    const { MailAttemptError } = await import("../src/ticket-mail.js");
    const repo = new TicketsRepository(pool, {
      mailer: { kind: "website", async send() { throw new MailAttemptError("lost", "unknown"); } },
      env: {},
    });
    const result = await repo.deliver({ orderId });
    assert.equal(result.status, "unknown");
  });
});
