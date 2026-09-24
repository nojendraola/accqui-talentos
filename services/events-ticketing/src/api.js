// The Events booking service HTTP surface.
//
// This is the Cloud Run service shape from the architecture: the browser never
// reaches it directly and never holds a database credential. TalentOS calls it
// server-to-server; it re-checks authorization itself rather than trusting a
// caller's word about who is asking.
//
// Events, allocation, audit, orders and durable inventory reservations,
// payments, and DEVELOPMENT ticket issuance. The staff development settlement
// records an outcome the service was TOLD about, not one it observed, and so it
// can never issue a ticket: issuance requires an observed, amount-matched
// payment (tickets.js, and migration 007 in the database).
//
// Points are reached only through the Rewards seam, which in production refuses
// and names its dependency. No points balance is stored or computed here.
//
// Node's own http module, no framework — the service has exactly one runtime
// dependency (`pg`), which keeps its supply chain small enough to read.

import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { EventsRepository } from "./repository.js";
import { OrdersRepository } from "./orders.js";
import { PaymentsRepository } from "./payments.js";
import { PaymentError } from "./stripe.js";
import { TicketError, TicketsRepository } from "./tickets.js";
import { AuthenticationError, AuthorizationError, IdentityUnavailableError, MemberSetupRequiredError } from "./authorization.js";
import { AdministrationGrants } from "./administration.js";
import { ScanningError, ScanningRepository } from "./scanning.js";
import { ValidationError } from "./validation.js";
import {
  assertGuestQuantity,
  consumeGuestAccessExchange,
  issueGuestAccessToken,
  requireGuestWebsite,
  validateGuestCheckout,
  verifyGuestAccessToken,
} from "./guest-access.js";

const MAX_BODY_BYTES = 32 * 1024;

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large");
      error.httpStatus = 413; error.code = "payload_too_large";
      throw error;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body is not valid JSON");
    error.httpStatus = 400; error.code = "invalid_request";
    throw error;
  }
}

/** The RAW bytes, for signature verification.
 *
 *  Signatures are computed over exactly what was sent. Parsing to JSON and
 *  re-serialising changes the bytes — different key order, different number
 *  formatting — and every signature then fails. This is the single most common
 *  way a webhook integration is broken, so the raw body never becomes an object
 *  before it has been verified. */
async function readRaw(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large");
      error.httpStatus = 413; error.code = "payload_too_large";
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function send(res, status, body, requestId) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    // Authenticated responses are never cached by an intermediary.
    "cache-control": "private, no-store",
    "x-request-id": requestId,
  });
  res.end(payload);
}

/** One error shape for every failure, and nothing in it that a caller should
 *  not see: no stack, no SQL, no hostname. `requestId` is what a support
 *  conversation quotes; the detail stays in the server log. */
function sendError(res, error, requestId) {
  const status = Number.isInteger(error?.httpStatus) ? error.httpStatus : 500;
  const body = {
    code: error?.code ?? "internal_error",
    message: status === 500 ? "Something went wrong. Please try again." : error.message,
    requestId,
    retryable: status >= 500 || status === 503,
  };
  if (error instanceof ValidationError) body.fields = error.fields;
  if (error instanceof ScanningError && error.details) body.details = error.details;
  if (status === 500) {
    console.error(JSON.stringify({
      severity: "ERROR", requestId,
      errorType: error?.name ?? "UnknownError",
      message: error?.message,
    }));
  }
  send(res, status, body, requestId);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The address tickets will be sent to, or null.
 *
 * ── WHY A VERIFIED ACTOR IS NOT ENOUGH ─────────────────────────────────────
 * An earlier version of this accepted any address from a `rewards-verified`
 * caller. That was wrong, and a test now demonstrates it: a customer holds
 * their OWN perfectly good session, so their actor really is verified — which
 * proves who is asking, and says nothing about whether the address they typed
 * belongs to them. With curl they could have had their tickets emailed
 * anywhere.
 *
 * So the address is accepted only on an ASSERTION FROM THE WEBSITE, which read
 * it server-side from the signed-in session's verified claims. The shared
 * secret proves the caller is our own server rather than a person holding a
 * customer token; it is the same trust model as every other service-to-service
 * credential here, and it is what the recorded `source` actually means.
 *
 * ── WHAT THIS DOES AND DOES NOT PROVE ──────────────────────────────────────
 * It proves the address came from the website's verified read. It does not
 * independently re-verify the address inside this service — that would need a
 * second identity verifier, which the architecture deliberately does not have.
 * If the secret leaks, the assertion is forgeable; that is true of every
 * service credential in this system and is why it is configuration, not code.
 *
 * Without the assertion the address is DROPPED, not refused. An address is not
 * a condition of buying a ticket: the booking succeeds, the tickets are owned,
 * and delivery is honestly undeliverable rather than quietly sent somewhere
 * nobody verified.
 */
function deliveryContact(value, actor, headers, env) {
  if (typeof value !== "string") return null;
  const email = value.trim();
  if (email.length < 3 || email.length > 320) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  // The caller must be a verified individual...
  if (actor?.source !== "rewards-verified") return null;
  // ...AND must be the website, asserting what it read from that session.
  // Trimmed, as the website trims its copy and the preflight measures it: a
  // secret stored with a trailing newline must not silently drop every address.
  const expected = env?.EVENTS_CONTACT_ASSERTION_TOKEN?.trim();
  if (typeof expected !== "string" || expected.length < 24) return null;
  const presented = headers?.["x-accqui-contact-assertion"];
  if (typeof presented !== "string" || presented.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < presented.length; i += 1) {
    diff |= presented.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  if (diff !== 0) return null;
  return email;
}

export function createApp({ pool, authorizer, memberAuthorizer, rewards, paymentProvider,
  webhookSecret, ticketSigner = null, ticketMailer = null, eventStaffAuthorizer = null, scanningTiming = null,
  env = process.env }) {
  const repo = new EventsRepository(pool);
  const orders = memberAuthorizer && rewards
    ? new OrdersRepository(pool, rewards, env)
    : null;
  // Payments exist only where orders do. A payments surface without an order to
  // attach money to is not a useful thing to expose.
  const tickets = orders
    ? new TicketsRepository(pool, { signer: ticketSigner, rewards, mailer: ticketMailer, env })
    : null;
  const payments = orders
    ? new PaymentsRepository(pool, { provider: paymentProvider, webhookSecret, orders, rewards, tickets, env })
    : null;
  // Offline scanning. Present only with an event-staff authorizer; timing is
  // DEVELOPMENT configuration (production values are not approved), and
  // without it nothing prepares a pack or enforces a checkout deadline.
  const scanning = eventStaffAuthorizer
    ? new ScanningRepository(pool, { signer: ticketSigner, payments, timing: scanningTiming })
    : null;

  /** Resolve an event staff member and require one of `roles` for the event. */
  async function eventStaff(req, eventId, roles, { action, requestId }) {
    if (!scanning) {
      throw Object.assign(new Error("Offline scanning is not available on this instance"),
        { httpStatus: 503, code: "scanning_unavailable" });
    }
    let actor;
    try {
      actor = await eventStaffAuthorizer.authorize(req.headers);
    } catch (error) {
      await repo.recordDenied({
        actorRef: error instanceof AuthenticationError ? "unauthenticated" : "unauthorised",
        action, resourceRef: eventId, reason: error.message.slice(0, 200), requestId,
      }).catch(() => {});
      throw error;
    }
    if (eventId !== null) await scanning.requireRole(actor, eventId, roles, { action, requestId });
    return actor;
  }

  async function scannerDevice(req) {
    if (!scanning) {
      throw Object.assign(new Error("Offline scanning is not available on this instance"),
        { httpStatus: 503, code: "scanning_unavailable" });
    }
    return scanning.authenticateDevice(req.headers.authorization);
  }

  const grants = new AdministrationGrants(pool);

  /**
   * Identify the caller, then check they may administer. Both, every time.
   *
   * TWO SEPARATE QUESTIONS, in this order. `authorizer.authorize` says WHO this
   * is — at the same identity boundary customers use — and
   * `requireAdministration` says whether that person holds a grant. Being able
   * to sign in is not permission to administer anything.
   *
   * Every `/v1/staff/...` route already went through this one function, which is
   * why individual authorization could be added here rather than at thirteen
   * call sites — and why a privileged route added later cannot quietly miss it.
   *
   * Both failures are audited, and the second with the REAL person's reference
   * rather than "unauthorised" — knowable precisely because identity is
   * established before authority is checked.
   */
  async function staff(req, { action, resourceRef, requestId }) {
    let actor;
    try {
      actor = await authorizer.authorize(req.headers);
    } catch (error) {
      await repo.recordDenied({
        actorRef: error instanceof AuthenticationError ? "unauthenticated" : "unauthorised",
        action, resourceRef, reason: error.message.slice(0, 200), requestId,
      }).catch(() => {});
      throw error;
    }
    // The development principal is exempt from the grant check, because it is
    // not a person: it has no member reference a grant could be keyed on, and it
    // exists only where no identity provider does. Its isolation comes from the
    // three conditions on `createDevelopmentAuthorizer` — which cannot be
    // satisfied in production, where the authorizer cannot even be constructed —
    // not from this line.
    if (actor.source !== "development") {
      await grants.requireAdministration(actor, { action, resourceRef, requestId });
    }
    return actor;
  }

  /** Resolve the acting member, recording the refusal like the staff path does. */
  async function member(req, { action, resourceRef, requestId }) {
    if (!orders) {
      throw Object.assign(new Error(
        "Ordering is not available: this service was started without a member authorizer "
        + "or a Rewards adapter."), { httpStatus: 503, code: "orders_unavailable" });
    }
    try {
      return await memberAuthorizer.authorize(req.headers);
    } catch (error) {
      await repo.recordDenied({
        actorRef: error instanceof AuthenticationError ? "unauthenticated" : "unauthorised",
        action, resourceRef, reason: error.message.slice(0, 200), requestId,
      }).catch(() => {});
      throw error;
    }
  }

  return async function handle(req, res) {
    const requestId = req.headers["x-request-id"] || randomUUID();
    const url = new URL(req.url, "http://service.invalid");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const seg = path.split("/").filter(Boolean);

    try {
      if (req.method === "GET" && path === "/health/live") return send(res, 200, { status: "live" }, requestId);
      if (req.method === "GET" && path === "/health/ready") {
        try {
          await pool.query("select 1");
          return send(res, 200, { status: "ready" }, requestId);
        } catch {
          return send(res, 503, { status: "unavailable" }, requestId);
        }
      }

      // ── Customer discovery ───────────────────────────────────────────────
      // No authorization: a published event is public information. It reads the
      // published_events VIEW, so a draft cannot leak through this path.
      if (req.method === "GET" && path === "/v1/events") {
        const limit = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
        return send(res, 200, { items: await repo.listPublished({ limit: Number.isSafeInteger(limit) ? limit : 50 }) }, requestId);
      }
      if (req.method === "GET" && seg[0] === "v1" && seg[1] === "events" && seg.length === 3) {
        if (!UUID.test(seg[2])) return send(res, 404, { code: "not_found", message: "Event not found", requestId }, requestId);
        return send(res, 200, await repo.getPublished(seg[2]), requestId);
      }

      // ── The member's points, PASSED THROUGH ──────────────────────────────
      // This service stores no balance and computes none. The route exists so a
      // screen can show a true number instead of a hard-coded one, and it holds
      // nothing: it forwards the Rewards seam's answer and labels which
      // implementation produced it. It is NOT `/v1/points/balance` — that name
      // belongs to the Rewards API, and a look-alike here is how a second
      // authority starts.
      if (req.method === "GET" && path === "/v1/me/points") {
        const actor = await member(req, { action: "points.read", requestId });
        const balance = await rewards.balance(actor.ref, { memberToken: actor.token });
        // `held` is DERIVED from the two figures Rewards reports, not a third
        // balance: points encumbered by holds (checkouts in progress) that are
        // still confirmed but not available to spend again. Shown so held
        // points read as held, not as lost.
        const held = Number.isSafeInteger(balance.confirmed) && Number.isSafeInteger(balance.spendable)
          ? Math.max(0, balance.confirmed - balance.spendable) : null;
        return send(res, 200, { ...balance, held, authority: "rewards-service" }, requestId);
      }

      // ── Ticket verification keys: PUBLIC ─────────────────────────────────
      // Public halves only, for one trust domain, labelled. This is what a
      // future offline scanner builds its key set from. A production scanner
      // must be configured for the PRODUCTION domain and will refuse these.
      if (req.method === "GET" && path === "/v1/ticket-verification-keys") {
        if (!tickets) return send(res, 200, { trustDomain: "DEVELOPMENT", keys: [] }, requestId);
        const domain = tickets.trustDomain;
        return send(res, 200, {
          trustDomain: domain,
          keys: await tickets.verificationKeys(domain),
          ...(domain === "DEVELOPMENT" ? {
            warning: "DEVELOPMENT keys. Tickets signed with them are test tickets and are not valid for "
              + "entry. Production verifiers must not trust this domain.",
          } : {}),
        }, requestId);
      }

      // ── My tickets ───────────────────────────────────────────────────────
      // Owner-only, filtered on member_ref in SQL.
      if (req.method === "GET" && path === "/v1/me/tickets") {
        const actor = await member(req, { action: "tickets.list", requestId });
        return send(res, 200, { items: await tickets.listForMember(actor.ref) }, requestId);
      }

      // ── Payment provider webhooks ────────────────────────────────────────
      // NOT authenticated by a credential, and it must not be: the provider has
      // none. It is authenticated by a SIGNATURE over the raw body, with a
      // replay window. An unverified delivery is refused and never acknowledged.
      //
      // Everything durably recorded answers 200 — including events deliberately
      // ignored — because a non-2xx earns a retry, and retrying something we
      // decided about is noise. Only a failure to verify, or a failure to
      // record, is allowed to fail.
      if (req.method === "POST" && path === "/v1/payments/webhook") {
        if (!payments) {
          return send(res, 503, { code: "payments_unavailable",
            message: "Payments are not available on this instance", requestId }, requestId);
        }
        const rawBody = await readRaw(req);
        const result = await payments.handleWebhook({
          rawBody,
          signatureHeader: req.headers["stripe-signature"],
        });
        return send(res, 200, { received: true, ...result }, requestId);
      }

      // ── Guest checkout ─────────────────────────────────────────────────
      // Public browsing remains unauthenticated, but writing an order is only
      // accepted from the website service over its private shared assertion.
      // The customer receives an order-scoped signed token: it can read and pay
      // this order only, never a member profile, points balance or another order.
      if (req.method === "POST" && path === "/v1/guest/access/exchange") {
        requireGuestWebsite(req.headers, env);
        const body = await readJson(req);
        const guest = await consumeGuestAccessExchange(pool, {
          orderId: body.orderId,
          code: body.code,
        }, env);
        return send(res, 200, {
          accessToken: issueGuestAccessToken({ orderId: body.orderId, guestRef: guest.ref }, env),
        }, requestId);
      }

      if (seg[0] === "v1" && seg[1] === "guest" && seg[2] === "orders") {
        if (!orders) {
          return send(res, 503, { code: "orders_unavailable",
            message: "Ordering is not available on this instance", requestId }, requestId);
        }
        if (req.method === "POST" && seg.length === 3) {
          requireGuestWebsite(req.headers, env);
          const body = await readJson(req);
          const contact = validateGuestCheckout(body);
          assertGuestQuantity(body.quantity, env);
          const idempotencyKey = req.headers["idempotency-key"];
          const { order, replayed } = await orders.reserve({
            memberRef: contact.guestRef,
            memberToken: null,
            eventId: body.eventId,
            quantity: body.quantity,
            requestedPoints: 0,
            pricingVersion: body.pricingVersion,
            idempotencyKey,
            requestId,
            deliveryEmail: contact.email,
            guestContact: contact,
            guest: true,
          });
          return send(res, replayed ? 200 : 201, {
            order,
            accessToken: issueGuestAccessToken({ orderId: order.id, guestRef: contact.guestRef }, env),
          }, requestId);
        }

        if (seg.length >= 4) {
          const orderId = seg[3];
          if (!UUID.test(orderId)) {
            return send(res, 404, { code: "order_not_found", message: "Order not found", requestId }, requestId);
          }
          const guest = verifyGuestAccessToken(req.headers.authorization, orderId, env);
          if (req.method === "GET" && seg.length === 4) {
            const order = await orders.get(orderId, guest.ref);
            return send(res, 200, { ...order, event: await orders.eventSummary(order.eventId) }, requestId);
          }
          if (req.method === "GET" && seg[4] === "tickets" && seg.length === 5) {
            if (!tickets) return send(res, 503, { code: "tickets_unavailable",
              message: "Tickets are not available on this instance", requestId }, requestId);
            return send(res, 200, await tickets.getForOrder(orderId, guest.ref), requestId);
          }
          if (req.method === "POST" && seg[4] === "payment" && seg.length === 5) {
            if (!payments) {
              return send(res, 503, { code: "payments_unavailable",
                message: "Payments are not available on this instance", requestId }, requestId);
            }
            if (scanning) await scanning.assertCheckoutOpen(orderId);
            return send(res, 200, await payments.createIntent({
              orderId, memberRef: guest.ref, requestId,
            }), requestId);
          }
          if (req.method === "POST" && seg[4] === "payment" && seg[5] === "reconcile" && seg.length === 6) {
            if (!payments) {
              return send(res, 503, { code: "payments_unavailable",
                message: "Payments are not available on this instance", requestId }, requestId);
            }
            return send(res, 200, await payments.reconcile({
              orderId, memberRef: guest.ref, requestId,
            }), requestId);
          }
        }
      }

      // ── Member orders ────────────────────────────────────────────────────
      // Every route re-resolves the member. An order is only ever readable or
      // mutable by the member reference that created it — the repository
      // filters on `member_ref` in the WHERE clause rather than checking
      // ownership after loading, so a mismatched id is a 404 and not a leak.
      if (seg[0] === "v1" && seg[1] === "orders") {
        if (req.method === "POST" && seg.length === 2) {
          const actor = await member(req, { action: "order.reserve", requestId });
          const body = await readJson(req);
          const idempotencyKey = req.headers["idempotency-key"];
          const { order, replayed } = await orders.reserve({
            memberRef: actor.ref,
            // Present only when a verified customer session is doing the asking.
            // Rewards requires it to hold that member's points, and requires it
            // to be live — which is what stops points being spent for somebody
            // who is not there.
            memberToken: actor.token,
            eventId: body.eventId,
            quantity: body.quantity,
            requestedPoints: body.requestedPoints ?? 0,
            pricingVersion: body.pricingVersion,
            idempotencyKey,
            requestId,
            // Where to send the tickets. The WEBSITE verified this server-side
            // from the signed-in session before calling; there is no browser
            // field for it and none may be added.
            //
            // It is accepted ONLY on the verified-identity path. A caller
            // identified by a development header has not had anything verified,
            // so an address from that path is refused rather than stored —
            // otherwise the one field the whole delivery rests on would be the
            // one field anybody could assert.
            deliveryEmail: deliveryContact(body.deliveryEmail, actor, req.headers, env),
          });
          // A replay is 200, a new reservation 201: a caller that retried after
          // a lost response can tell which happened without guessing.
          return send(res, replayed ? 200 : 201, order, requestId);
        }
        if (req.method === "GET" && seg.length === 2) {
          const actor = await member(req, { action: "order.list", requestId });
          return send(res, 200, { items: await orders.listForMember(actor.ref) }, requestId);
        }
        if (seg.length >= 3) {
          const orderId = seg[2];
          if (!UUID.test(orderId)) {
            await member(req, { action: "order.read", requestId });
            return send(res, 404, { code: "order_not_found", message: "Order not found", requestId }, requestId);
          }
          if (req.method === "GET" && seg.length === 3) {
            const actor = await member(req, { action: "order.read", resourceRef: orderId, requestId });
            // `get` is the ownership check (404 for anyone else's order); only
            // then is the event summary read.
            const order = await orders.get(orderId, actor.ref);
            return send(res, 200, { ...order, event: await orders.eventSummary(order.eventId) }, requestId);
          }
          if (req.method === "GET" && seg[3] === "tickets" && seg.length === 4) {
            const actor = await member(req, { action: "order.tickets.read", resourceRef: orderId, requestId });
            return send(res, 200, await tickets.getForOrder(orderId, actor.ref), requestId);
          }
          if (req.method === "POST" && seg[3] === "payment-attempt" && seg.length === 4) {
            const actor = await member(req, { action: "order.payment_attempt", resourceRef: orderId, requestId });
            const body = await readJson(req);
            return send(res, 200, await orders.attachPaymentAttempt(
              orderId, actor.ref, body.paymentAttemptRef, { requestId }), requestId);
          }
          if (req.method === "POST" && seg[3] === "payment-attempt" && seg[4] === "clear" && seg.length === 5) {
            const actor = await member(req, { action: "order.payment_attempt_clear", resourceRef: orderId, requestId });
            return send(res, 200, await orders.clearPaymentAttempt(orderId, actor.ref, { requestId }), requestId);
          }
          // Begin paying. The amount is NEVER read from this request: it comes
          // from the order's frozen pricing inside the service.
          if (req.method === "POST" && seg[3] === "payment" && seg.length === 4) {
            const actor = await member(req, { action: "order.payment", resourceRef: orderId, requestId });
            if (!payments) {
              return send(res, 503, { code: "payments_unavailable",
                message: "Payments are not available on this instance", requestId }, requestId);
            }
            // After sales close and the checkout window ends, no NEW attempt.
            if (scanning) await scanning.assertCheckoutOpen(orderId);
            return send(res, 200, await payments.createIntent({
              orderId, memberRef: actor.ref, requestId }), requestId);
          }
          // DEVELOPMENT ONLY. Drives the simulated provider to an outcome and
          // emits the SIGNED webhook a real provider would send, so signature
          // verification, duplicate detection, ordering, the amount check and
          // the outbox all run exactly as in production. Refused outright
          // whenever a real provider is configured — otherwise this would be a
          // route for fabricating a settlement.
          if (req.method === "POST" && seg[3] === "payment" && seg[4] === "simulate" && seg.length === 5) {
            const actor = await member(req, { action: "order.payment_simulate", resourceRef: orderId, requestId });
            if (!payments || !paymentProvider || paymentProvider.kind !== "development") {
              return send(res, 403, { code: "simulation_unavailable",
                message: "Payment simulation is only available with the development provider",
                requestId }, requestId);
            }
            const body = await readJson(req);
            return send(res, 200, await payments.simulateForDevelopment({
              orderId, memberRef: actor.ref, outcome: body.outcome, requestId }), requestId);
          }
          // Ask the provider what actually happened. The recovery path when a
          // webhook never arrived; it never releases anything.
          if (req.method === "POST" && seg[3] === "payment" && seg[4] === "reconcile" && seg.length === 5) {
            const actor = await member(req, { action: "order.payment_reconcile", resourceRef: orderId, requestId });
            if (!payments) {
              return send(res, 503, { code: "payments_unavailable",
                message: "Payments are not available on this instance", requestId }, requestId);
            }
            return send(res, 200, await payments.reconcile({
              orderId, memberRef: actor.ref, requestId }), requestId);
          }
          if (req.method === "POST" && seg[3] === "release" && seg.length === 4) {
            const actor = await member(req, { action: "order.release", resourceRef: orderId, requestId });
            // A customer may only state their OWN reason. The operational
            // reasons — a failed payment, an abandoned attempt — are assertions
            // about the provider and belong to staff, who can check.
            await orders.get(orderId, actor.ref);  // 404 for someone else's order, before asking the provider
            if (payments) await payments.assertCannotSucceed(orderId);
            const released = await orders.release(orderId, actor.ref, "CUSTOMER_CANCELLED", { requestId });
            // 202 while the release waits for Rewards to confirm the points are
            // back; the seat is returned only after that (a queued sync finishes it).
            return send(res, released.status === "RELEASED" ? 200 : 202, released, requestId);
          }
        }
      }

      // ── Staff administration ─────────────────────────────────────────────
      if (seg[0] === "v1" && seg[1] === "staff" && seg[2] === "orders") {
        if (!orders) {
          return send(res, 503, { code: "orders_unavailable",
            message: "Ordering is not available on this instance", requestId }, requestId);
        }
        // The overdue queue. A READ, for a person. There is deliberately no
        // endpoint that takes this list and releases it: an order past its
        // window may still be paid, so releasing it needs someone to establish
        // that it cannot be, and to say which reason applies.
        if (req.method === "GET" && seg[3] === "overdue" && seg.length === 4) {
          await staff(req, { action: "order.overdue.read", requestId });
          return send(res, 200, {
            items: await orders.listOverdue({}),
            note: "Advisory only. Nothing here is released automatically; an order past "
              + "its window may still be paid.",
          }, requestId);
        }
        // Work off the durable outbox. A staff-triggered drain stands in for the
        // scheduler this service does not have yet; the work itself is the same
        // either way, and every action it performs is idempotent.
        if (req.method === "POST" && seg[3] === "outbox" && seg[4] === "drain" && seg.length === 5) {
          await staff(req, { action: "payments.outbox.drain", requestId });
          if (!payments) {
            return send(res, 503, { code: "payments_unavailable",
              message: "Payments are not available on this instance", requestId }, requestId);
          }
          return send(res, 200, { processed: await payments.drainOutbox({}) }, requestId);
        }
        // Put an abandoned item back in the queue. The recovery action that
        // makes the attention queue more than a list of regrets.
        if (req.method === "POST" && seg[3] === "outbox" && seg[5] === "retry" && seg.length === 6) {
          const actor = await staff(req, { action: "payments.outbox.retry", resourceRef: seg[4], requestId });
          if (!payments) {
            return send(res, 503, { code: "payments_unavailable",
              message: "Payments are not available on this instance", requestId }, requestId);
          }
          if (!UUID.test(seg[4])) {
            return send(res, 404, { code: "outbox_item_not_found", message: "No such outbox item", requestId }, requestId);
          }
          return send(res, 200, await payments.retryAbandoned({
            outboxId: seg[4], staffRef: actor.ref, requestId }), requestId);
        }
        // A person acknowledges one attention item (018). Changes nothing else.
        if (req.method === "POST" && seg[3] === "attention" && seg[4] === "acknowledgements" && seg.length === 5) {
          const actor = await staff(req, { action: "payments.attention.acknowledge", requestId });
          if (!payments) {
            return send(res, 503, { code: "payments_unavailable",
              message: "Payments are not available on this instance", requestId }, requestId);
          }
          const body = await readJson(req);
          return send(res, 200, await payments.acknowledgeAttention({
            kind: body.kind, ref: body.ref, note: body.note, actor, requestId }), requestId);
        }
        // Payments needing a person. A READ.
        if (req.method === "GET" && seg[3] === "attention" && seg.length === 4) {
          await staff(req, { action: "payments.attention.read", requestId });
          if (!payments) {
            return send(res, 503, { code: "payments_unavailable",
              message: "Payments are not available on this instance", requestId }, requestId);
          }
          return send(res, 200, await payments.attentionQueue({}), requestId);
        }
        // One order, for a person looking into it. A READ with no member scope,
        // which is exactly why it is staff-only and audited like every other
        // privileged read. It carries the order's `memberRef` because the
        // recovery operations below already require one in their body and
        // nothing else reports it.
        if (req.method === "GET" && seg.length === 4 && UUID.test(seg[3])) {
          await staff(req, { action: "order.read", resourceRef: seg[3], requestId });
          const order = await orders.getForStaff(seg[3]);
          return send(res, 200, {
            order,
            tickets: tickets ? await tickets.listForOrderAsStaff(seg[3]) : [],
          }, requestId);
        }
        if (seg.length >= 5 && UUID.test(seg[3])) {
          const orderId = seg[3];
          const body = await readJson(req);
          // Checkout safety, not a refund or customer-order cancellation. The
          // service derives the member from the order, confirms every Stripe
          // intent cancelled, then releases points and inventory idempotently.
          if (req.method === "POST" && seg[4] === "checkout" && seg[5] === "abandon" && seg.length === 6) {
            const actor = await staff(req, { action: "order.checkout.abandon", resourceRef: orderId, requestId });
            if (!payments) {
              return send(res, 503, { code: "payments_unavailable", message: "Payments are not available", requestId }, requestId);
            }
            const result = await payments.abandonCheckout({ orderId, staffRef: actor.ref, requestId });
            return send(res, result.releasePending ? 202 : 200, result, requestId);
          }
          if (!body.memberRef) {
            return send(res, 422, { code: "invalid_request",
              message: "memberRef is required", requestId }, requestId);
          }
          // Development settlement. The service is TOLD an outcome; it does not
          // observe one. No payment is taken and no ticket is issued.
          if (req.method === "POST" && seg[4] === "settle") {
            await staff(req, { action: "order.settle", resourceRef: orderId, requestId });
            return send(res, 200, await orders.markPaid(
              orderId, body.memberRef, body.settlementRef ?? "development-settlement", { requestId }), requestId);
          }
          // Cancel the open payment attempt THROUGH THE PROVIDER and report, per
          // intent, whether it can still succeed. Releases nothing.
          if (req.method === "POST" && seg[4] === "payment" && seg[5] === "cancel" && seg.length === 6) {
            const actor = await staff(req, { action: "order.payment.cancel", resourceRef: orderId, requestId });
            if (!payments) {
              return send(res, 503, { code: "payments_unavailable", message: "Payments are not available", requestId }, requestId);
            }
            return send(res, 200, await payments.cancelOpenAttempt({
              orderId, memberRef: body.memberRef, staffRef: actor.ref, requestId }), requestId);
          }
          if (req.method === "POST" && seg[4] === "release") {
            await staff(req, { action: "order.release", resourceRef: orderId, requestId });
            // Only once the provider confirms no payment for this order can still
            // succeed. An uncertain outcome keeps every hold.
            if (payments) await payments.assertCannotSucceed(orderId);
            const released = await orders.release(orderId, body.memberRef, body.reason, { requestId });
            return send(res, released.status === "RELEASED" ? 200 : 202, released, requestId);
          }
        }
      }

      // Who this request is, and who else may administer. A READ.
      //
      // The screen shows both: an administrator should be able to see the
      // identity their actions are being recorded against, and who else holds
      // the same access. There is deliberately no WRITE here — the serving role
      // has SELECT on the grants table and nothing more (migration 013), so
      // granting and revoking need database access and go through
      // scripts/grant-administration.mjs.
      if (req.method === "GET" && path === "/v1/staff/administration") {
        const actor = await staff(req, { action: "administration.read", requestId });
        return send(res, 200, {
          actor: { ref: actor.ref, source: actor.source, scope: actor.scope ?? null },
          grants: await grants.list(),
        }, requestId);
      }

      // Staff: find a ticket by the reference printed on it. A READ.
      //
      // The reference must be COMPLETE. A prefix search that accepted three
      // characters would be an enumeration oracle over every ticket sold, and
      // the point of this screen is answering "a customer is on the phone with
      // reference ABCDE-12345", not browsing.
      if (req.method === "GET" && path === "/v1/staff/tickets") {
        await staff(req, { action: "tickets.lookup", requestId });
        if (!tickets) {
          return send(res, 503, { code: "tickets_unavailable", message: "Tickets are not available", requestId }, requestId);
        }
        return send(res, 200, {
          items: await tickets.findByReferenceForStaff(url.searchParams.get("reference")),
        }, requestId);
      }

      // Staff: check a credential's signature and event. NOT admission.
      if (req.method === "POST" && path === "/v1/staff/tickets/verify") {
        await staff(req, { action: "tickets.verify", requestId });
        if (!tickets) {
          return send(res, 503, { code: "tickets_unavailable", message: "Tickets are not available", requestId }, requestId);
        }
        const body = await readJson(req);
        if (typeof body.credential !== "string" || typeof body.eventId !== "string" || !UUID.test(body.eventId)) {
          return send(res, 422, { code: "invalid_request",
            message: "credential (text) and eventId (uuid) are required", requestId }, requestId);
        }
        return send(res, 200, await tickets.verifyForStaff({
          credential: body.credential, eventId: body.eventId.toLowerCase() }), requestId);
      }

      // Staff: mark one ticket NOT VALID FOR ENTRY, with a note (017). The
      // refunded-ticket admission procedure; it moves no money and no points.
      if (req.method === "POST" && seg[0] === "v1" && seg[1] === "staff" && seg[2] === "tickets"
          && seg.length === 5 && seg[4] === "entry-revocation") {
        const ticketId = seg[3];
        const actor = await staff(req, { action: "ticket.entry.revoke", resourceRef: ticketId, requestId });
        if (!tickets) {
          return send(res, 503, { code: "tickets_unavailable", message: "Tickets are not available", requestId }, requestId);
        }
        if (!UUID.test(ticketId)) {
          return send(res, 404, { code: "ticket_not_found", message: "Ticket not found", requestId }, requestId);
        }
        const body = await readJson(req);
        return send(res, 200, await tickets.revokeEntry({
          ticketId: ticketId.toLowerCase(), note: body.note, actor, requestId }), requestId);
      }

      if (seg[0] === "v1" && seg[1] === "staff" && seg[2] === "events") {
        if (req.method === "GET" && seg.length === 3) {
          await staff(req, { action: "event.list", requestId });
          return send(res, 200, { items: await repo.listAllForStaff({}) }, requestId);
        }
        if (req.method === "POST" && seg.length === 3) {
          const actor = await staff(req, { action: "event.create", requestId });
          const body = await readJson(req);
          return send(res, 201, await repo.createEvent(actor, body, { requestId }), requestId);
        }
        if (seg.length >= 4) {
          const eventId = seg[3];
          if (!UUID.test(eventId)) {
            await staff(req, { action: "event.read", requestId });
            return send(res, 404, { code: "not_found", message: "Event not found", requestId }, requestId);
          }
          if (req.method === "GET" && seg.length === 4) {
            await staff(req, { action: "event.read", resourceRef: eventId, requestId });
            return send(res, 200, await repo.getForStaff(eventId), requestId);
          }
          if (req.method === "PATCH" && seg.length === 4) {
            const actor = await staff(req, { action: "event.update", resourceRef: eventId, requestId });
            const body = await readJson(req);
            const { expectedVersion, ...fields } = body;
            return send(res, 200, await repo.updateEvent(actor, eventId, fields, { expectedVersion, requestId }), requestId);
          }
          if (req.method === "POST" && seg[4] === "allocation" && seg.length === 5) {
            const actor = await staff(req, { action: "event.allocation.set", resourceRef: eventId, requestId });
            const body = await readJson(req);
            return send(res, 200, await repo.setAllocation(actor, eventId, body.allocation, { requestId }), requestId);
          }
          if (req.method === "POST" && seg[4] === "transitions" && seg.length === 5) {
            const actor = await staff(req, { action: "event.transition", resourceRef: eventId, requestId });
            const body = await readJson(req);
            const to = body.to;
            if (!["PUBLISHED", "SALES_CLOSED", "CANCELLED"].includes(to)) {
              return send(res, 422, { code: "invalid_request", message: "to must be PUBLISHED, SALES_CLOSED or CANCELLED", requestId }, requestId);
            }
            return send(res, 200, await repo.transition(actor, eventId, to, {
              expectedVersion: body.expectedVersion, reason: body.reason, requestId }), requestId);
          }
          if (req.method === "GET" && seg[4] === "audit" && seg.length === 5) {
            await staff(req, { action: "event.audit.read", resourceRef: eventId, requestId });
            return send(res, 200, { items: await repo.recentAudit(eventId) }, requestId);
          }
          // Who is holding this event's allocation. A READ.
          //
          // Administration cannot act on an allocation refusal without it: "12
          // already committed" names a number, and this names the orders behind
          // it. Nothing here releases, settles or cancels anything.
          if (req.method === "GET" && seg[4] === "orders" && seg.length === 5) {
            await staff(req, { action: "event.orders.read", resourceRef: eventId, requestId });
            if (!orders) {
              return send(res, 503, { code: "orders_unavailable",
                message: "Ordering is not available on this instance", requestId }, requestId);
            }
            // Confirms the event exists first, so an unknown id is a 404 rather
            // than an empty list that reads as "this event has sold nothing".
            await repo.getForStaff(eventId);
            return send(res, 200, { items: await orders.listForEvent(eventId) }, requestId);
          }
        }
      }

      // ── Accqui staff: per-event staff grants ─────────────────────────────
      if (seg[0] === "v1" && seg[1] === "staff" && seg[2] === "events" && seg[4] === "staff-grants" && UUID.test(seg[3] ?? "")) {
        if (!scanning) return send(res, 503, { code: "scanning_unavailable", message: "Offline scanning is not available", requestId }, requestId);
        const eventId = seg[3].toLowerCase();
        if (req.method === "GET" && seg.length === 5) {
          await staff(req, { action: "event.staff_grants.read", resourceRef: eventId, requestId });
          return send(res, 200, { items: await scanning.listGrants(eventId) }, requestId);
        }
        if (req.method === "POST" && seg.length === 5) {
          const actor = await staff(req, { action: "event.staff_grant", resourceRef: eventId, requestId });
          return send(res, 200, { items: await scanning.grant(actor, eventId, await readJson(req), { requestId }) }, requestId);
        }
        if (req.method === "POST" && seg.length === 7 && seg[6] === "revoke") {
          const actor = await staff(req, { action: "event.staff_revoke", resourceRef: eventId, requestId });
          return send(res, 200, { items: await scanning.revokeGrant(actor, eventId, seg[5], { requestId }) }, requestId);
        }
      }

      // ── Event staff: scanning management ─────────────────────────────────
      // Identity from the event-staff seam; authority from the grants table,
      // checked on every request.
      // Who this door request is, and nothing else. A READ, with NO event in
      // it: it deliberately checks no grant, because "who am I signed in as" is
      // answerable before knowing which event anybody means. Every route that
      // DOES something still requires a grant for that particular event.
      if (req.method === "GET" && path === "/v1/event-staff/me") {
        const actor = await eventStaff(req, null, [], { action: "event_staff.me", requestId });
        return send(res, 200, { actor: { ref: actor.ref, source: actor.source } }, requestId);
      }

      if (seg[0] === "v1" && seg[1] === "event-staff" && seg[2] === "events") {
        if (req.method === "GET" && seg.length === 3) {
          const actor = await eventStaff(req, null, [], { action: "event_staff.events", requestId });
          return send(res, 200, { items: await scanning.eventsForStaff(actor) }, requestId);
        }
        const eventId = (seg[3] ?? "").toLowerCase();
        if (!UUID.test(eventId)) return send(res, 404, { code: "not_found", message: "Event not found", requestId }, requestId);
        const MANAGER = ["EVENT_MANAGER"];
        const ANY = ["EVENT_MANAGER", "SCANNER_OPERATOR"];
        if (req.method === "GET" && seg[4] === "scanning" && seg.length === 5) {
          await eventStaff(req, eventId, ANY, { action: "scanning.overview", requestId });
          return send(res, 200, await scanning.overview(eventId), requestId);
        }
        if (req.method === "POST" && seg[4] === "close-sales" && seg.length === 5) {
          const actor = await eventStaff(req, eventId, MANAGER, { action: "event.sales_close", requestId });
          return send(res, 200, await scanning.closeSales(actor, eventId, { requestId }), requestId);
        }
        if (req.method === "POST" && seg[4] === "reconcile-checkouts" && seg.length === 5) {
          const actor = await eventStaff(req, eventId, MANAGER, { action: "event.checkout_reconcile", requestId });
          return send(res, 200, await scanning.reconcileCheckouts(eventId, { actor, requestId }), requestId);
        }
        if (req.method === "POST" && seg[4] === "devices" && seg.length === 5) {
          const actor = await eventStaff(req, eventId, ANY, { action: "scanner.device_register", requestId });
          return send(res, 201, await scanning.registerDevice(actor, eventId, await readJson(req), { requestId }), requestId);
        }
        if (req.method === "POST" && seg[4] === "devices" && seg[6] === "activate" && seg.length === 7) {
          const actor = await eventStaff(req, eventId, MANAGER, { action: "scanner.device_activate", requestId });
          return send(res, 200, await scanning.activateDevice(actor, eventId, seg[5], { requestId }), requestId);
        }
        if (req.method === "POST" && seg[4] === "devices" && seg[6] === "retire" && seg.length === 7) {
          const actor = await eventStaff(req, eventId, MANAGER, { action: "scanner.device_retire", requestId });
          return send(res, 200, await scanning.retireDevice(actor, eventId, seg[5], { requestId }), requestId);
        }
        if (req.method === "POST" && seg[4] === "packs" && seg.length === 5) {
          const actor = await eventStaff(req, eventId, MANAGER, { action: "scanner.pack_prepare", requestId });
          return send(res, 201, await scanning.preparePack(actor, eventId, { requestId }), requestId);
        }
        if (req.method === "POST" && seg[4] === "conflicts" && seg[6] === "resolve" && seg.length === 7) {
          const actor = await eventStaff(req, eventId, MANAGER, { action: "scanner.conflict_resolve", requestId });
          return send(res, 200, await scanning.resolveConflict(actor, eventId, seg[5], await readJson(req), { requestId }), requestId);
        }
      }

      // ── Scanner device ───────────────────────────────────────────────────
      if (seg[0] === "v1" && seg[1] === "scanner") {
        const device = await scannerDevice(req);
        if (req.method === "GET" && path === "/v1/scanner/device") {
          return send(res, 200, await scanning.deviceStatus(device), requestId);
        }
        if (req.method === "GET" && path === "/v1/scanner/pack") {
          return send(res, 200, await scanning.latestPackForDevice(device), requestId);
        }
        if (req.method === "POST" && path === "/v1/scanner/pack-acknowledgements") {
          return send(res, 200, await scanning.acknowledgePack(device, await readJson(req), { requestId }), requestId);
        }
        if (req.method === "POST" && path === "/v1/scanner/admissions") {
          return send(res, 200, await scanning.syncAdmissions(device, await readJson(req), { requestId }), requestId);
        }
        if (req.method === "POST" && path === "/v1/scanner/storage-loss") {
          return send(res, 200, await scanning.reportStorageLoss(device, await readJson(req), { requestId }), requestId);
        }
        if (req.method === "POST" && path === "/v1/scanner/surrender") {
          return send(res, 200, await scanning.surrender(device, await readJson(req), { requestId }), requestId);
        }
      }

      return send(res, 404, { code: "not_found", message: "Not found", requestId }, requestId);
    } catch (error) {
      if (error instanceof AuthenticationError || error instanceof AuthorizationError
        || error instanceof IdentityUnavailableError || error instanceof MemberSetupRequiredError) {
        // The third one is a 503 and must never be answered as a refusal: the
        // customer's session may be perfectly good and unusable only because we
        // could not ask. Telling them to sign in again would be a lie, and at
        // scale a self-inflicted sign-out of everybody at once.
        return sendError(res, error, requestId);
      }
      if (error instanceof PaymentError || error instanceof TicketError || error instanceof ScanningError) {
        return sendError(res, error, requestId);
      }
      // A database CHECK or trigger that the code layer did not catch first is
      // still a refusal, not a crash: surface it as a conflict with its own
      // message rather than a 500 that says nothing.
      if (error?.code === "23514" || error?.code === "23P01" || error?.routine === "ExecConstraints") {
        return sendError(res, Object.assign(new Error(error.message.split("\n")[0]), {
          httpStatus: 409, code: "constraint_violation" }), requestId);
      }
      return sendError(res, error, requestId);
    }
  };
}

export function createHttpServer(options) {
  const handle = createApp(options);
  return createServer((req, res) => { handle(req, res).catch(() => { try { res.destroy(); } catch {} }); });
}
