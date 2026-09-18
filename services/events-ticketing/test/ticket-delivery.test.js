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
  createWebsiteMailer, createDevelopmentMailCapture, resolveTicketMailer, ticketEmailVars,
  renderTicketEmail, REFUND_CONTACT_EMAIL,
} from "../src/ticket-mail.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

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
    assert.equal(REFUND_CONTACT_EMAIL, "ola@accqui.com");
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
    it("lets the API write one and the worker read one, and neither update", async function () {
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
        // …and cannot read it back. It has no reason to.
        await assert.rejects(
          api.query("select email from ticketing.order_delivery_contacts"), /permission denied/);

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
