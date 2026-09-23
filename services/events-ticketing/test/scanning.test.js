// Offline scanning, against REAL PostgreSQL (migration 010).
//
// Runs the scanning repository AS THE RESTRICTED API ROLE and checkout-deadline
// reconciliation AS THE RESTRICTED WORKER ROLE, so the grants are proved, not
// assumed. The owner connection only creates fixtures and attempts the writes a
// person might try by hand during an incident.
//
// Uses the DEVELOPMENT payment provider, Rewards adapter and signing key. It is
// evidence about this service's rules and the database's guarantees, not about
// Stripe, a phone or production timing (not approved).
//
// Requires TEST_DATABASE_URL, TEST_API_DATABASE_URL and TEST_WORKER_DATABASE_URL.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { EventsRepository } from "../src/repository.js";
import { OrdersRepository } from "../src/orders.js";
import { PaymentsRepository } from "../src/payments.js";
import { TicketsRepository } from "../src/tickets.js";
import { createTicketSigner } from "../src/ticket-credentials.js";
import { createDevelopmentMailCapture } from "../src/ticket-mail.js";
import { createDevelopmentPaymentProvider } from "../src/stripe.js";
import { createDevelopmentRewardsAdapter } from "../src/rewards-adapter.js";
import { ScanningRepository, resolveScanningTiming } from "../src/scanning.js";
import { verifyPack } from "../src/scanner-pack.js";
import { createHttpServer } from "../src/api.js";
import {
  createDevelopmentAuthorizer, createDevelopmentEventStaffAuthorizer, createDevelopmentMemberAuthorizer,
  resolveEventStaffAuthorizer, AuthorizationError,
} from "../src/authorization.js";

const OWNER_URL = process.env.TEST_DATABASE_URL;
const API_URL = process.env.TEST_API_DATABASE_URL;
const WORKER_URL = process.env.TEST_WORKER_DATABASE_URL;
const SKIP = (!OWNER_URL || !API_URL || !WORKER_URL)
  && "TEST_DATABASE_URL, TEST_API_DATABASE_URL and TEST_WORKER_DATABASE_URL must all be set";

const STAFF = { kind: "STAFF", ref: "dev:accqui-admin", scope: "accqui", source: "development" };
const MANAGER = { kind: "EVENT_STAFF", ref: "dev:event-manager", source: "development-unverified" };
const OPERATOR = { kind: "EVENT_STAFF", ref: "dev:door-operator", source: "development-unverified" };
const SECRET = "whsec_test_secret";
const ENV = { NODE_ENV: "test" };
const WINDOW = 60;
const TIMING = Object.freeze({ kind: "development", checkoutWindowSeconds: WINDOW,
  earliestPreparationSecondsBeforeStart: 400 * 24 * 3600, packGraceAfterEndSeconds: 7200 });
const afterWindow = () => new Date(Date.now() + (WINDOW + 5) * 1000);

describe("scanning configuration and identity seams", () => {
  it("has no timing in production, whatever is set", () => {
    assert.equal(resolveScanningTiming({ NODE_ENV: "production", EVENTS_DEV_SCANNER: "true",
      EVENTS_DEV_SCANNER_CHECKOUT_WINDOW_SECONDS: "1", EVENTS_DEV_SCANNER_EARLIEST_PREPARATION_SECONDS_BEFORE_START: "1",
      EVENTS_DEV_SCANNER_PACK_GRACE_AFTER_END_SECONDS: "1" }), null);
    assert.equal(resolveScanningTiming({ NODE_ENV: "development" }), null);
  });
  it("refuses to start with incomplete development timing", () => {
    assert.throws(() => resolveScanningTiming({ NODE_ENV: "development", EVENTS_DEV_SCANNER: "true" }),
      /EVENTS_DEV_SCANNER_CHECKOUT_WINDOW_SECONDS/);
  });
  it("refuses every event staff request in production", async () => {
    const authorizer = resolveEventStaffAuthorizer({ NODE_ENV: "production", EVENTS_DEV_EVENT_STAFF_AUTH: "true" });
    assert.equal(authorizer.kind, "production");
    await assert.rejects(authorizer.authorize({ "x-accqui-dev-staff-ref": "dev:someone" }), AuthorizationError);
    assert.throws(() => createDevelopmentEventStaffAuthorizer({ NODE_ENV: "production", EVENTS_DEV_EVENT_STAFF_AUTH: "true" }));
  });
  it("labels a development staff identity as unverified", async () => {
    const actor = await createDevelopmentEventStaffAuthorizer({ NODE_ENV: "development", EVENTS_DEV_EVENT_STAFF_AUTH: "true" })
      .authorize({ "x-accqui-dev-staff-ref": "dev:door-operator" });
    assert.deepEqual(actor, { kind: "EVENT_STAFF", ref: "dev:door-operator", source: "development-unverified" });
  });
});

describe("offline scanning (restricted roles)", { skip: SKIP }, () => {
  let owner; let apiPool; let workerPool;
  let rewards; let provider; let signer;
  let events; let orders; let payments; let scanning; let workerScanning; let tickets;

  before(async () => {
    owner = new pg.Pool({ connectionString: OWNER_URL, max: 4 });
    apiPool = new pg.Pool({ connectionString: API_URL, max: 8 });
    workerPool = new pg.Pool({ connectionString: WORKER_URL, max: 4 });
    rewards = createDevelopmentRewardsAdapter({ ...ENV, EVENTS_DEV_REWARDS_ADAPTER: "true", EVENTS_DEV_REWARDS_SEED_POINTS: "0" });
    provider = createDevelopmentPaymentProvider({ ...ENV, EVENTS_DEV_PAYMENTS: "true" });
    signer = createTicketSigner(generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .privateKey.export({ type: "pkcs8", format: "pem" }));
    const mailer = createDevelopmentMailCapture({ directory: mkdtempSync(join(tmpdir(), "accqui-scan-mail-")) });
    const wire = (pool) => {
      const o = new OrdersRepository(pool, rewards, ENV);
      const t = new TicketsRepository(pool, { signer, rewards, mailer, env: ENV });
      const p = new PaymentsRepository(pool, { provider, webhookSecret: SECRET, orders: o, rewards, tickets: t, env: ENV });
      return { orders: o, payments: p, tickets: t,
        scanning: new ScanningRepository(pool, { signer, payments: p, timing: TIMING }) };
    };
    events = new EventsRepository(apiPool);
    ({ orders, payments, scanning, tickets } = wire(apiPool));
    const w = wire(workerPool);
    workerScanning = new ScanningRepository(workerPool, { signer, payments: w.payments, timing: TIMING, recordPayments: false });
  });
  after(async () => { await Promise.all([owner.end(), apiPool.end(), workerPool.end()]); });

  async function eventWithStaff() {
    const event = await events.createEvent(STAFF, {
      title: "Scanning Test Event", description: "Door test.", venueName: "Hall", venueAddress: "1 Street",
      venueCity: "Leeds", startsAt: "2027-06-01T19:00:00.000Z", endsAt: "2027-06-01T23:00:00.000Z",
      timezone: "Europe/London", entryConditions: [], regularPence: 1200, minimumPence: 1000, allocation: 20,
    }, { requestId: "t" });
    await events.transition(STAFF, event.id, "PUBLISHED", { requestId: "t" });
    await scanning.grant(STAFF, event.id, { staffRef: MANAGER.ref, role: "EVENT_MANAGER" });
    await scanning.grant(STAFF, event.id, { staffRef: OPERATOR.ref, role: "SCANNER_OPERATOR" });
    return events.getForStaff(event.id);
  }

  function signedEvent(type, intentId, extra = {}) {
    const body = { id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`, type,
      created: Math.floor(Date.now() / 1000), data: { object: { id: intentId, ...extra } } };
    const raw = Buffer.from(JSON.stringify(body));
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", SECRET).update(Buffer.concat([Buffer.from(`${t}.`), raw])).digest("hex");
    return { rawBody: raw, signatureHeader: `t=${t},v1=${v1}` };
  }

  async function reserve(event, quantity = 1) {
    const m = `dev:scan-${randomUUID()}`;
    const { order } = await orders.reserve({ memberRef: m, eventId: event.id, quantity, requestedPoints: 0,
      pricingVersion: event.pricingVersion, idempotencyKey: `scan-${randomUUID()}`, requestId: "t" });
    return { m, order };
  }

  async function issued(event, quantity = 2) {
    const { m, order } = await reserve(event, quantity);
    const intent = await payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" });
    await payments.handleWebhook(signedEvent("payment_intent.succeeded", intent.paymentIntentId, { amount_received: order.payablePence }));
    await payments.drainOutbox({ orderId: order.id });
    await payments.drainOutbox({ orderId: order.id });
    const { rows } = await owner.query("select id from ticketing.tickets where order_id = $1 order by ordinal", [order.id]);
    assert.equal(rows.length, quantity);
    return { m, order, ticketIds: rows.map((r) => r.id) };
  }

  const codes = (readiness) => readiness.blockers.map((b) => b.code);

  it("enforces per-event roles: an operator cannot close sales or prepare packs; no grant means no access", async () => {
    const event = await eventWithStaff();
    await assert.rejects(scanning.requireRole(OPERATOR, event.id, ["EVENT_MANAGER"]), AuthorizationError);
    await assert.rejects(scanning.requireRole({ kind: "EVENT_STAFF", ref: "dev:stranger" }, event.id, ["SCANNER_OPERATOR", "EVENT_MANAGER"]),
      AuthorizationError);
    const grants = await scanning.listGrants(event.id);
    const operatorGrant = grants.find((g) => g.staffRef === OPERATOR.ref);
    await scanning.revokeGrant(STAFF, event.id, operatorGrant.id);
    await assert.rejects(scanning.requireRole(OPERATOR, event.id, ["SCANNER_OPERATOR"]), AuthorizationError);
  });

  it("a ticket marked not valid for entry leaves the next door pack, and nothing about it can be undone", async () => {
    const event = await eventWithStaff();
    const { m, order, ticketIds: [refunded, kept] } = await issued(event, 2);
    await scanning.closeSales(MANAGER, event.id);
    const device = await scanning.registerDevice(OPERATOR, event.id, { label: "Door phone" });
    await scanning.activateDevice(MANAGER, event.id, device.deviceId);
    assert.equal((await scanning.preparePack(MANAGER, event.id, { now: afterWindow() })).ticketCount, 2);
    const phone = await scanning.authenticateDevice(`Scanner ${device.deviceId}.${device.deviceSecret}`);
    await scanning.acknowledgePack(phone, { packVersion: 1 });
    const doorPack = async () => (await tickets.listForOrderAsStaff(order.id)).find((t) => t.id === refunded).entryRevocation.doorPack;
    const staleNote = async () => (await scanning.readiness(event.id, { now: afterWindow() })).notes
      .find((n) => n.code === "PACK_LISTS_REVOKED_TICKETS");

    await assert.rejects(tickets.revokeEntry({ ticketId: refunded, note: " x ", actor: STAFF, requestId: "t" }),
      (e) => e.code === "note_required" && e.httpStatus === 422);
    const first = await tickets.revokeEntry({ ticketId: refunded, note: "Refunded by email, 23 Sep", actor: STAFF, requestId: "t" });
    assert.equal(first.alreadyRevoked, false);
    assert.equal(first.doorPack.listedInPackVersion, 1, "the phone's pack still lists it, and the answer says so");
    assert.match(first.doorPack.message, /door phone's pack v1 still lists this ticket.*screenshot/);
    const again = await tickets.revokeEntry({ ticketId: refunded, note: "a different note", actor: STAFF, requestId: "t" });
    assert.equal(again.alreadyRevoked, true);
    assert.equal(again.entryRevocation.note, "Refunded by email, 23 Sep", "the first record stands");

    // Staff are told on every read, and readiness says so.
    assert.equal((await doorPack()).listedInPackVersion, 1);
    assert.deepEqual([(await staleNote()).packVersion, (await staleNote()).count], [1, 1]);
    const next = await scanning.preparePack(MANAGER, event.id, { now: afterWindow() });
    assert.equal(next.ticketCount, 1);
    // PREPARING a pack without it is not enough: the phone still holds v1 until
    // it downloads and acknowledges v2. The warning must not clear early.
    assert.equal((await doorPack()).listedInPackVersion, 1);
    assert.match((await doorPack()).message, /pack v1 still lists.*Pack v2 without it is prepared; the phone must download it/);
    assert.ok(await staleNote(), "readiness still warns while the phone is on v1");
    await scanning.acknowledgePack(phone, { packVersion: next.packVersion });
    const { rows: [doc] } = await owner.query(
      "select document from ticketing.scanner_packs where event_id = $1 and pack_version = $2", [event.id, next.packVersion]);
    assert.deepEqual(doc.document.tickets.map((t) => t.ticketId), [kept]);
    assert.equal(await staleNote(), undefined, "cleared once the phone acknowledged a pack without it");
    assert.match((await doorPack()).message, /acknowledged pack v2, which does not list this ticket/);

    // The customer sees that it may not enter, not the staff note; staff see both.
    const mine = await tickets.getForOrder(order.id, m);
    const shown = mine.tickets.find((t) => t.id === refunded);
    assert.equal(shown.validForEntry, false);
    assert.ok(shown.entryRevokedAt);
    assert.ok(!JSON.stringify(mine).includes("Refunded by email"), "the note is a staff record");
    assert.equal(mine.tickets.find((t) => t.id === kept).entryRevokedAt, null);
    const staffView = await tickets.listForOrderAsStaff(order.id);
    assert.equal(staffView.find((t) => t.id === refunded).entryRevocation.note, "Refunded by email, 23 Sep");
    assert.equal(staffView.find((t) => t.id === refunded).entryRevocation.doorPack.listedInPackVersion, null);

    // Insert-only: the booking service's own role cannot edit or remove it, and the ticket itself is untouched.
    await assert.rejects(apiPool.query("update ticketing.ticket_entry_revocations set note = 'x' where ticket_id = $1", [refunded]));
    await assert.rejects(apiPool.query("delete from ticketing.ticket_entry_revocations where ticket_id = $1", [refunded]));
    assert.equal((await owner.query("select status from ticketing.tickets where id = $1", [refunded])).rows[0].status, "ACTIVE");
    const { rows: audit } = await owner.query(
      "select actor_ref from ticketing.audit_events where action = 'ticket.entry_revoked' and resource_ref = $1", [refunded]);
    assert.deepEqual(audit.map((a) => a.actor_ref), [STAFF.ref], "audited once, not on the repeat");
  });

  it("acknowledging attention items changes no payment, points, ticket, admission, delivery or readiness state", async () => {
    const event = await eventWithStaff();
    const paid = await issued(event, 2);
    const unpaid = await reserve(event, 1); // an unresolved reservation: a readiness BLOCKER after close
    const { rows: [intent] } = await owner.query(
      "select provider_intent_id from ticketing.payment_intents where order_id = $1", [paid.order.id]);
    const refund = signedEvent("charge.refunded", "unused");
    const refundBody = JSON.parse(refund.rawBody.toString());
    refundBody.data.object = { id: `ch_${randomUUID().slice(0, 12)}`, object: "charge", payment_intent: intent.provider_intent_id,
      refunded: true, amount_refunded: paid.order.payablePence };
    const raw = Buffer.from(JSON.stringify(refundBody)); const t = Math.floor(Date.now() / 1000);
    const escalated = await payments.handleWebhook({ rawBody: raw,
      signatureHeader: `t=${t},v1=${createHmac("sha256", SECRET).update(Buffer.concat([Buffer.from(`${t}.`), raw])).digest("hex")}` });
    assert.equal(escalated.status, "escalated");
    // An email whose outcome nobody can state (as the worker records after the provider window).
    await owner.query("update ticketing.ticket_deliveries set status = 'UNKNOWN', last_error = 'outcome unknown past the provider window' where order_id = $1", [paid.order.id]);
    await scanning.closeSales(MANAGER, event.id);
    const device = await scanning.registerDevice(OPERATOR, event.id, { label: "Door phone" });
    await scanning.activateDevice(MANAGER, event.id, device.deviceId);

    const snapshot = async () => {
      const q = async (sql) => (await owner.query(sql, [event.id])).rows;
      return {
        orders: await q("select id, status, points_hold_status, fulfilment_status, released_reason from ticketing.orders where event_id = $1 order by id"),
        tickets: await q("select id, status from ticketing.tickets where event_id = $1 order by id"),
        revocations: await q("select r.ticket_id from ticketing.ticket_entry_revocations r join ticketing.tickets t on t.id = r.ticket_id where t.event_id = $1"),
        admissions: await q("select record_id from ticketing.ticket_admissions where event_id = $1"),
        paymentEvents: await q(`select e.provider_event_id, e.outcome from ticketing.payment_events e
          join ticketing.payment_intents p on p.provider_intent_id = e.provider_intent_id
          join ticketing.orders o on o.id = p.order_id where o.event_id = $1 order by 1`),
        intents: await q("select p.provider_intent_id, p.status from ticketing.payment_intents p join ticketing.orders o on o.id = p.order_id where o.event_id = $1 order by 1"),
        deliveries: await q("select d.order_id, d.status, d.attempts from ticketing.ticket_deliveries d join ticketing.orders o on o.id = d.order_id where o.event_id = $1 order by 1"),
        outbox: await q("select x.id, x.kind, x.status from ticketing.outbox x join ticketing.orders o on o.id = x.order_id where o.event_id = $1 order by 1"),
      };
    };
    const blockers = async () => (await scanning.readiness(event.id, { now: afterWindow() })).blockers;
    const before = await snapshot();
    const blockedBefore = await blockers();
    assert.ok(blockedBefore.some((b) => b.code === "RESERVATION_UNRESOLVED" && b.orderId === unpaid.order.id));

    await payments.acknowledgeAttention({ kind: "PAYMENT_EVENT", ref: `${escalated.eventId}:ESCALATED`,
      note: "Refunded manually in Stripe", actor: STAFF, requestId: "t" });
    await payments.acknowledgeAttention({ kind: "TICKET_DELIVERY", ref: paid.order.id,
      note: "Customer confirmed they have the email", actor: STAFF, requestId: "t" });
    await payments.drainOutbox({ orderId: paid.order.id }); // the worker runs; nothing is resent or resolved

    assert.deepEqual(await snapshot(), before, "no underlying state moved");
    assert.deepEqual(await blockers(), blockedBefore, "readiness blockers are exactly as they were");
    await assert.rejects(scanning.preparePack(MANAGER, event.id, { now: afterWindow() }), (e) => e.code === "pack_not_ready",
      "an acknowledgement is not a way past readiness");
    // The refunded tickets are still valid for entry: acknowledging is not revoking.
    assert.equal((await tickets.getForOrder(paid.order.id, paid.m)).tickets.filter((t) => t.entryRevokedAt).length, 0);
  });

  it("stops new payments after the published close even when nobody closed sales by hand", async () => {
    const event = await eventWithStaff();
    const waiting = await reserve(event, 1);
    // The event's own close passes; its status is still PUBLISHED.
    await owner.query("update ticketing.events set sales_close_at = now() where id = $1", [event.id]);
    await scanning.assertCheckoutOpen(waiting.order.id);
    await assert.rejects(scanning.assertCheckoutOpen(waiting.order.id, { now: afterWindow() }),
      (e) => e.code === "checkout_closed");
  });

  it("never takes payment for a cancelled event: not a new attempt, not an open one, not after a close", async () => {
    const event = await eventWithStaff();
    const fresh = await reserve(event, 1);
    const open = await reserve(event, 1);
    await payments.createIntent({ orderId: open.order.id, memberRef: open.m, requestId: "t" });
    await scanning.closeSales(MANAGER, event.id);
    await events.transition(STAFF, event.id, "CANCELLED", { requestId: "t" });
    for (const { order, m } of [fresh, open]) {
      await assert.rejects(payments.createIntent({ orderId: order.id, memberRef: m, requestId: "t" }),
        (e) => e.code === "event_cancelled" && e.httpStatus === 409);
    }
    // Cancelling a closed event keeps its checkout deadline; it does not reopen it.
    await assert.rejects(scanning.assertCheckoutOpen(fresh.order.id, { now: afterWindow() }),
      (e) => e.code === "checkout_closed");
  });

  it("blocks final preparation until sales close, the checkout window ends and every order is resolved — with no exclusion", async () => {
    const event = await eventWithStaff();
    await issued(event, 1);
    const stuck = await reserve(event, 1);
    const paying = await reserve(event, 1);
    const payingIntent = await payments.createIntent({ orderId: paying.order.id, memberRef: paying.m, requestId: "t" });

    const device = await scanning.registerDevice(OPERATOR, event.id, { label: "Door phone" });
    await scanning.activateDevice(MANAGER, event.id, device.deviceId);

    assert.ok(codes(await scanning.readiness(event.id)).includes("SALES_OPEN"));
    await scanning.closeSales(MANAGER, event.id);
    const inWindow = await scanning.readiness(event.id);
    assert.ok(codes(inWindow).includes("CHECKOUT_WINDOW_OPEN"));

    const later = await scanning.readiness(event.id, { now: afterWindow() });
    assert.deepEqual(codes(later).sort(), ["PAYMENT_OPEN", "RESERVATION_UNRESOLVED"]);
    assert.ok(later.blockers.some((b) => b.orderId === stuck.order.id));
    assert.ok(later.blockers.some((b) => b.orderId === paying.order.id));
    await assert.rejects(scanning.preparePack(MANAGER, event.id, { now: afterWindow() }),
      (e) => e.code === "pack_not_ready" && e.details.blockers.length === 2);

    // After the deadline no NEW attempt starts; the open one is reconciled, not released.
    await assert.rejects(scanning.assertCheckoutOpen(stuck.order.id, { now: afterWindow() }), (e) => e.code === "checkout_closed");
    await scanning.assertCheckoutOpen(paying.order.id, { now: afterWindow() });
    provider.simulate(payingIntent.paymentIntentId, "succeeded");
    // The worker, at the deadline: asks the provider, records nothing in the payment record.
    const pass = await workerScanning.reconcileCheckouts(event.id, { now: afterWindow() });
    assert.deepEqual([pass.settled, pass.providerSucceeded, pass.checkedBy], [0, 1, "WORKER"]);
    assert.ok(codes(await scanning.readiness(event.id, { now: afterWindow() })).includes("PAYMENT_SUCCEEDED_UNRECORDED"));
    assert.equal((await owner.query("select status from ticketing.orders where id = $1", [paying.order.id])).rows[0].status,
      "PENDING_PAYMENT", "the worker does not write the payment record");
    // The booking service records it.
    const recorded = await scanning.reconcileCheckouts(event.id, { now: afterWindow() });
    assert.deepEqual([recorded.settled, recorded.checkedBy], [1, "BOOKING_SERVICE"]);
    assert.equal((await owner.query("select status from ticketing.orders where id = $1", [stuck.order.id])).rows[0].status,
      "RESERVED", "reconciliation releases nothing");
    await payments.drainOutbox({ orderId: paying.order.id });
    await payments.drainOutbox({ orderId: paying.order.id });

    // The reserved order is resolved only by an explicit, evidenced release.
    await payments.assertCannotSucceed(stuck.order.id);
    await orders.release(stuck.order.id, stuck.m, "ORDER_EXPIRED_UNPAID", { requestId: "t" });

    const ready = await scanning.readiness(event.id, { now: afterWindow() });
    assert.deepEqual(ready.blockers, []);
    const prepared = await scanning.preparePack(MANAGER, event.id, { now: afterWindow() });
    assert.equal(prepared.ticketCount, 2);
    assert.equal(prepared.acknowledged, false);
  });

  it("allows one active device per event and no remote takeover, in code and in the database", async () => {
    const event = await eventWithStaff();
    const first = await scanning.registerDevice(OPERATOR, event.id, { label: "Phone A" });
    const second = await scanning.registerDevice(OPERATOR, event.id, { label: "Phone B" });
    await scanning.activateDevice(MANAGER, event.id, first.deviceId);
    await assert.rejects(scanning.activateDevice(MANAGER, event.id, second.deviceId), (e) => e.code === "device_already_active");
    await assert.rejects(scanning.retireDevice(MANAGER, event.id, first.deviceId), (e) => e.code === "invalid_device_state");
    // By hand, as the table owner: still refused.
    await assert.rejects(owner.query("update ticketing.scanner_devices set status = 'RETIRED' where id = $1", [first.deviceId]),
      /invalid scanner device transition ACTIVE -> RETIRED/);
    await assert.rejects(owner.query("update ticketing.scanner_devices set status = 'ACTIVE', authority_epoch = 99 where id = $1", [second.deviceId]),
      /scanner_devices_one_active/);
  });

  it("authenticates devices by secret, and keeps server-recorded packs distinct from acknowledged ones", async () => {
    const event = await eventWithStaff();
    const { ticketIds } = await issued(event, 2);
    const registered = await scanning.registerDevice(OPERATOR, event.id, { label: "Door phone" });
    await assert.rejects(scanning.authenticateDevice(`Scanner ${registered.deviceId}.${"A".repeat(43)}`), /not valid/);
    await scanning.activateDevice(MANAGER, event.id, registered.deviceId);
    await scanning.closeSales(MANAGER, event.id);
    await scanning.preparePack(MANAGER, event.id, { now: afterWindow() });

    const device = await scanning.authenticateDevice(`Scanner ${registered.deviceId}.${registered.deviceSecret}`);
    const { pack, verificationKeys } = await scanning.latestPackForDevice(device);
    const keys = new Map(verificationKeys.keys.map((k) => [k.keyId, k]));
    const verified = verifyPack(pack, { trustDomain: "DEVELOPMENT", keys, scannerId: registered.deviceId });
    assert.equal(verified.ok, true);
    assert.deepEqual([...verified.pack.tickets.keys()].sort(), [...ticketIds].sort());

    let overview = await scanning.overview(event.id);
    assert.deepEqual(overview.packs.map((p) => [p.serverRecorded, p.scannerAcknowledged]), [[true, false]]);
    await scanning.acknowledgePack(device, { packVersion: pack.packVersion });
    overview = await scanning.overview(event.id);
    assert.deepEqual(overview.packs.map((p) => [p.serverRecorded, p.scannerAcknowledged]), [[true, true]]);
    assert.ok(overview.limitations.some((l) => /manual cash refund does not change a ticket's validity/.test(l)));
  });

  it("synchronises each admission exactly once, keeps a second admission as a conflict, and hands over only when clean", async () => {
    const event = await eventWithStaff();
    const { ticketIds } = await issued(event, 2);
    const registered = await scanning.registerDevice(OPERATOR, event.id, { label: "Phone A" });
    await scanning.activateDevice(MANAGER, event.id, registered.deviceId);
    await scanning.closeSales(MANAGER, event.id);
    const first = await scanning.preparePack(MANAGER, event.id, { now: afterWindow() });
    const device = await scanning.authenticateDevice(`Scanner ${registered.deviceId}.${registered.deviceSecret}`);

    const record = (ticketId, sequence) => ({ recordId: randomUUID(), scannerId: device.id, authorityEpoch: device.authorityEpoch,
      eventId: event.id, ticketId, packVersion: first.packVersion, sequence, admittedAt: new Date().toISOString() });
    const a = record(ticketIds[0], 1);
    assert.deepEqual((await scanning.syncAdmissions(device, { records: [a] })).results, [{ recordId: a.recordId, status: "accepted" }]);
    const again = await scanning.syncAdmissions(device, { records: [a] });
    assert.deepEqual(again.results, [{ recordId: a.recordId, status: "duplicate" }]);
    assert.equal((await owner.query("select count(*)::int n from ticketing.ticket_admissions where ticket_id = $1", [ticketIds[0]])).rows[0].n, 1);

    // A second record for the same ticket is evidence of a double admission.
    const dup = record(ticketIds[0], 2);
    assert.equal((await scanning.syncAdmissions(device, { records: [dup] })).results[0].status, "conflict");
    await assert.rejects(scanning.surrender(device, { lastSequence: 2, disabledLocallyAt: new Date().toISOString() }),
      (e) => e.code === "conflicts_unresolved");
    await scanning.resolveConflict(MANAGER, event.id, dup.recordId, { note: "Same guest re-scanned at the door; admitted once." });

    // Surrender needs every sequence to have arrived and a local disable first.
    await assert.rejects(scanning.surrender(device, { lastSequence: 3, disabledLocallyAt: new Date().toISOString() }),
      (e) => e.code === "admissions_not_synchronised");
    await assert.rejects(scanning.surrender(device, { lastSequence: 2 }), (e) => e.code === "not_disabled_locally");
    await scanning.surrender(device, { lastSequence: 2, disabledLocallyAt: new Date().toISOString() });
    const surrendered = await scanning.authenticateDevice(`Scanner ${registered.deviceId}.${registered.deviceSecret}`);
    await assert.rejects(scanning.latestPackForDevice(surrendered), (e) => e.code === "device_not_active");
    await assert.rejects(scanning.syncAdmissions(surrendered, { records: [] }), (e) => e.code === "device_not_active");

    // Replacement: new epoch; its pack shows the synchronised admission.
    const replacement = await scanning.registerDevice(OPERATOR, event.id, { label: "Phone B" });
    const activated = await scanning.activateDevice(MANAGER, event.id, replacement.deviceId);
    assert.equal(activated.authorityEpoch, 2);
    await scanning.preparePack(MANAGER, event.id, { now: afterWindow() });
    const next = await scanning.authenticateDevice(`Scanner ${replacement.deviceId}.${replacement.deviceSecret}`);
    const { pack } = await scanning.latestPackForDevice(next);
    assert.equal(pack.authorityEpoch, 2);
    assert.deepEqual(pack.tickets.find((t) => t.ticketId === ticketIds[0]).state, "ADMITTED");
    assert.deepEqual(pack.tickets.find((t) => t.ticketId === ticketIds[1]).state, "ADMISSIBLE");

    // Admission evidence cannot be edited or deleted, even by the owner.
    await assert.rejects(owner.query("delete from ticketing.ticket_admissions where record_id = $1", [a.recordId]), /cannot be deleted/);
    await assert.rejects(owner.query("update ticketing.scanner_packs set ticket_count = 0 where event_id = $1", [event.id]), /immutable/);
  });

  it("fails closed after a reported storage loss: no pack, no handover, no preparation, no clearing — but uploads still land", async () => {
    const event = await eventWithStaff();
    const { ticketIds } = await issued(event, 2);
    const registered = await scanning.registerDevice(OPERATOR, event.id, { label: "Phone" });
    await scanning.activateDevice(MANAGER, event.id, registered.deviceId);
    await scanning.closeSales(MANAGER, event.id);
    const { packVersion } = await scanning.preparePack(MANAGER, event.id, { now: afterWindow() });
    const auth = `Scanner ${registered.deviceId}.${registered.deviceSecret}`;
    let device = await scanning.authenticateDevice(auth);

    await assert.rejects(scanning.reportStorageLoss(device, { reason: "FORGOT_EVERYTHING" }), (e) => e.code === "invalid_request");
    const first = await scanning.reportStorageLoss(device, { reason: "JOURNAL_INCOMPLETE", localSequence: 0 });
    assert.equal(first.firstReport, true);
    const again = await scanning.reportStorageLoss(device, { reason: "BEHIND_SERVER", localSequence: 5 });
    assert.equal(again.firstReport, false, "the first report stands");
    assert.equal(again.device.storageLossReason, "JOURNAL_INCOMPLETE");

    device = await scanning.authenticateDevice(auth);
    assert.equal(device.storageLost, true);
    await assert.rejects(scanning.latestPackForDevice(device), (e) => e.code === "device_storage_lost");
    await assert.rejects(scanning.acknowledgePack(device, { packVersion }), (e) => e.code === "device_storage_lost");
    await assert.rejects(scanning.surrender(device, { lastSequence: 0, disabledLocallyAt: new Date().toISOString() }),
      (e) => e.code === "device_storage_lost");
    // What survived on the phone may still be uploaded.
    const { results } = await scanning.syncAdmissions(device, { records: [{ recordId: randomUUID(), scannerId: device.id,
      authorityEpoch: device.authorityEpoch, eventId: event.id, ticketId: ticketIds[0], packVersion, sequence: 1,
      admittedAt: new Date().toISOString() }] });
    assert.equal(results[0].status, "accepted");

    const readiness = await scanning.readiness(event.id, { now: afterWindow() });
    assert.ok(codes(readiness).includes("DEVICE_STORAGE_LOST"));
    await assert.rejects(scanning.preparePack(MANAGER, event.id, { now: afterWindow() }), (e) => e.code === "pack_not_ready");
    // No replacement while the lost device holds authority.
    const replacement = await scanning.registerDevice(OPERATOR, event.id, { label: "Replacement" });
    await assert.rejects(scanning.activateDevice(MANAGER, event.id, replacement.deviceId), (e) => e.code === "device_already_active");
    // Not by hand either.
    await assert.rejects(owner.query("update ticketing.scanner_devices set storage_loss_reported_at = null, storage_loss_reason = null where id = $1",
      [device.id]), /cannot be changed or cleared/);
    await assert.rejects(owner.query("update ticketing.scanner_devices set status = 'SURRENDERED' where id = $1", [device.id]),
      /cannot surrender/);
  });

  it("rejects malformed, foreign and reused records without storing them", async () => {
    const event = await eventWithStaff();
    const { ticketIds } = await issued(event, 1);
    const other = await eventWithStaff();
    const { ticketIds: otherTickets } = await issued(other, 1);
    const registered = await scanning.registerDevice(OPERATOR, event.id, { label: "Phone" });
    await scanning.activateDevice(MANAGER, event.id, registered.deviceId);
    await scanning.closeSales(MANAGER, event.id);
    const { packVersion } = await scanning.preparePack(MANAGER, event.id, { now: afterWindow() });
    const device = await scanning.authenticateDevice(`Scanner ${registered.deviceId}.${registered.deviceSecret}`);
    const base = { scannerId: device.id, authorityEpoch: device.authorityEpoch, eventId: event.id, packVersion,
      admittedAt: new Date().toISOString() };
    const ok = { ...base, recordId: randomUUID(), ticketId: ticketIds[0], sequence: 1 };
    const { results } = await scanning.syncAdmissions(device, { records: [
      ok,
      { ...base, recordId: randomUUID(), ticketId: otherTickets[0], sequence: 2 },
      { ...base, recordId: randomUUID(), ticketId: ticketIds[0], sequence: 1 },
      { ...base, recordId: ok.recordId, ticketId: ticketIds[0], sequence: 9 },
      { ...base, recordId: randomUUID(), ticketId: ticketIds[0], sequence: 3, authorityEpoch: 7 },
    ] });
    assert.deepEqual(results.map((r) => r.status === "rejected" ? r.reason : r.status),
      ["accepted", "unknown_ticket", "sequence_reused", "record_id_reused", "invalid_record"]);
  });

  it("enforces identity, grants and device credentials over HTTP, and never forwards a takeover", async () => {
    const staffToken = "scanning-http-test-staff-token-000001";
    const server = createHttpServer({
      pool: apiPool,
      authorizer: createDevelopmentAuthorizer({ NODE_ENV: "test", EVENTS_DEV_STAFF_AUTH: "true", EVENTS_DEV_STAFF_TOKEN: staffToken }),
      memberAuthorizer: createDevelopmentMemberAuthorizer({ NODE_ENV: "test", EVENTS_DEV_MEMBER_AUTH: "true" }),
      eventStaffAuthorizer: createDevelopmentEventStaffAuthorizer({ NODE_ENV: "test", EVENTS_DEV_EVENT_STAFF_AUTH: "true" }),
      scanningTiming: TIMING, rewards, paymentProvider: provider, webhookSecret: SECRET, ticketSigner: signer,
      env: { NODE_ENV: "test" },
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, { headers = {}, body } = {}) => {
      const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...headers },
        body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json() };
    };
    try {
      const event = await eventWithStaff();
      const manager = { "x-accqui-dev-staff-ref": MANAGER.ref };
      const stranger = { "x-accqui-dev-staff-ref": "dev:stranger" };

      assert.equal((await call("GET", `/v1/event-staff/events/${event.id}/scanning`)).status, 401);
      assert.equal((await call("GET", `/v1/event-staff/events/${event.id}/scanning`, { headers: stranger })).status, 403);
      assert.equal((await call("GET", `/v1/event-staff/events/${event.id}/scanning`, { headers: manager })).status, 200);
      // Granting roles is Accqui staff work, not event staff work.
      assert.equal((await call("POST", `/v1/staff/events/${event.id}/staff-grants`,
        { headers: manager, body: { staffRef: "dev:someone", role: "EVENT_MANAGER" } })).status, 401);
      assert.equal((await call("POST", `/v1/staff/events/${event.id}/staff-grants`,
        { headers: { authorization: `Bearer ${staffToken}` }, body: { staffRef: "dev:someone", role: "SCANNER_OPERATOR" } })).status, 200);
      // An operator may register a device but not activate one.
      const registered = await call("POST", `/v1/event-staff/events/${event.id}/devices`,
        { headers: { "x-accqui-dev-staff-ref": OPERATOR.ref }, body: { label: "HTTP phone" } });
      assert.equal(registered.status, 201);
      assert.equal((await call("POST", `/v1/event-staff/events/${event.id}/devices/${registered.body.deviceId}/activate`,
        { headers: { "x-accqui-dev-staff-ref": OPERATOR.ref } })).status, 403);
      assert.equal((await call("POST", `/v1/event-staff/events/${event.id}/devices/${registered.body.deviceId}/activate`,
        { headers: manager })).status, 200);
      // No route retires, replaces or overrides an ACTIVE device.
      assert.equal((await call("POST", `/v1/event-staff/events/${event.id}/devices/${registered.body.deviceId}/retire`,
        { headers: manager })).body.code, "invalid_device_state");
      assert.equal((await call("POST", `/v1/event-staff/events/${event.id}/devices/${registered.body.deviceId}/surrender`,
        { headers: manager })).status, 404);
      // Devices authenticate with their own secret, never a staff identity.
      assert.equal((await call("GET", "/v1/scanner/device", { headers: manager })).status, 401);
      assert.equal((await call("GET", "/v1/scanner/device",
        { headers: { authorization: `Scanner ${registered.body.deviceId}.${"x".repeat(43)}` } })).status, 401);
      const status = await call("GET", "/v1/scanner/device",
        { headers: { authorization: `Scanner ${registered.body.deviceId}.${registered.body.deviceSecret}` } });
      assert.equal(status.status, 200);
      assert.equal(status.body.device.status, "ACTIVE");
      assert.equal(JSON.stringify(status.body).includes(registered.body.deviceSecret), false, "the secret is never returned again");
      // Preparation before closure answers with the blockers, listed.
      const early = await call("POST", `/v1/event-staff/events/${event.id}/packs`, { headers: manager });
      assert.equal(early.status, 409);
      assert.ok(early.body.details.blockers.some((b) => b.code === "SALES_OPEN"));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
