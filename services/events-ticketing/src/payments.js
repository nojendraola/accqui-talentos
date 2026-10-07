// Payment orchestration: intents, webhooks and a durable outbox.
//
// ── THE RULES THIS FILE EXISTS TO HOLD ──────────────────────────────────────
//
// 1. THE AMOUNT COMES FROM THE ORDER, NEVER FROM A REQUEST. It is copied from
//    the order's frozen `payable_pence`, and the webhook compares what the
//    provider says it collected against that copy. A mismatch is escalated, not
//    settled.
//
// 2. A WEBHOOK IS NOT A FULFILMENT. It records a decision and enqueues the work.
//    Settling calls the Rewards service; doing that inline would mean a Rewards
//    outage fails the webhook, the provider retries, and meanwhile money has
//    been taken with nothing recording that it settled.
//
// 3. NOTHING RELEASES INVENTORY. A failed payment returns the order to RESERVED
//    so the customer can try again. A payment whose outcome is unknown leaves
//    everything exactly where it is and is recorded for review. "Recorded for
//    review" is the literal truth: it lands in a queue nobody is told about.
//    See `attentionQueue`.
//
// 4. PAID IS NOT FULFILLED. Settlement enqueues ISSUE_TICKETS; tickets exist
//    only once that item has independently re-checked the payment and the
//    points redemption and committed them (see tickets.js). Until then the
//    order is PAID with `fulfilment_status = 'PENDING'` and is described so.

import { createHmac, randomUUID } from "node:crypto";
import { PaymentError, verifyStripeSignature } from "./stripe.js";
import { OrderError } from "./orders.js";
import { RewardsRefusedError, RewardsUnavailableError } from "./rewards-adapter.js";

const MAX_OUTBOX_ATTEMPTS = 12;

/** How long a claimed item is hidden from other drainers.
 *
 *  Long enough that an ordinary item finishes well inside it, short enough that
 *  a worker killed mid-item does not hold the queue up for long. A test that
 *  passes an explicit `now` opts out entirely — it is driving the clock itself,
 *  and a lease would only fight it. */
function leaseSeconds(env = process.env) {
  const configured = Number(env?.EVENTS_OUTBOX_LEASE_SECONDS);
  return Number.isFinite(configured) && configured > 0 ? Math.min(configured, 600) : 60;
}

/** Exponential backoff, capped. A Rewards outage should be retried patiently,
 *  not hammered. */
function backoffSeconds(attempts) {
  return Math.min(2 ** Math.min(attempts, 10), 900);
}

export class PaymentsRepository {
  constructor(pool, { provider, webhookSecret, orders, rewards, tickets = null, env = process.env, faults } = {}) {
    this.pool = pool;
    // TEST seam, as in OrdersRepository: ignored unless NODE_ENV is exactly "test".
    this.faults = env?.NODE_ENV === "test" && typeof faults === "function" ? faults : null;
    this.tickets = tickets;
    this.provider = provider;
    this.webhookSecret = webhookSecret;
    this.orders = orders;
    this.rewards = rewards;
    this.env = env;
  }

  async #tx(fn) {
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      const result = await fn(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async #faultHook(point) {
    if (this.faults) await this.faults(point);
  }

  /**
   * A client secret is only handed out once Rewards has confirmed the attempt
   * on the points hold, so the discount's points cannot be given back while the
   * customer is paying. Rewards unreachable: 503, and a retry reuses the SAME
   * intent (nothing is created twice).
   */
  async #requirePointsAttached(orderId, memberRef, requestId) {
    try {
      await this.orders.syncPointsHold({ orderId, memberRef, requestId });
    } catch (error) {
      if (!(error instanceof RewardsUnavailableError || error instanceof RewardsRefusedError
        || error instanceof OrderError)) throw error;
    }
    const order = await this.orders.get(orderId, memberRef);
    if (order.pointsHoldRef && order.pointsSync.pending) {
      throw new PaymentError(
        "Your points discount could not be confirmed just now. Nothing was charged; please try again.",
        "points_sync_pending", 503);
    }
  }

  /**
   * Resolve Stripe's hosted-checkout return to its order. This is deliberately
   * bound to BOTH ids: an order UUID alone is not a bearer credential, and the
   * Checkout Session id must be the one recorded for that order.
   */
  async confirmationForHostedCheckout({ orderId, sessionId }) {
    if (typeof sessionId !== "string" || !/^cs_[A-Za-z0-9_]{10,255}$/.test(sessionId)) {
      throw new PaymentError("Booking confirmation was not found", "confirmation_not_found", 404);
    }
    const { rows: [match] } = await this.pool.query(`
      select o.member_ref
        from ticketing.checkout_sessions s
        join ticketing.orders o on o.id = s.order_id
       where s.order_id = $1 and s.provider_session_id = $2`, [orderId, sessionId]);
    if (!match) throw new PaymentError("Booking confirmation was not found", "confirmation_not_found", 404);
    const order = await this.orders.get(orderId, match.member_ref);
    return {
      id: order.id,
      eventId: order.eventId,
      status: order.status,
      fulfilmentStatus: order.fulfilmentStatus,
      quantity: order.quantity,
      payablePence: order.payablePence,
      currency: order.currency,
      event: await this.orders.eventSummary(order.eventId),
    };
  }

  /**
   * Begin a payment for an order.
   *
   * The order must be payable and must still hold its inventory. The amount is
   * read from the order row inside the transaction, so a caller cannot propose
   * one and a concurrent edit cannot change one (order pricing is frozen by
   * trigger anyway, which is the belt to this brace).
   */
  async createIntent({ orderId, memberRef, requestId }) {
    if (!this.provider) {
      throw new PaymentError(
        "Payments are not configured on this instance. No provider key is present, "
        + "and this service does not pretend to take money it cannot take.",
        "payments_unavailable", 503);
    }
    // Phase 1: decide, and claim the attempt slot, in one transaction.
    const claim = await this.#tx(async (client) => {
      const { rows } = await client.query(
        `select o.id, o.status, o.payable_pence, o.currency, o.points_hold_ref, o.member_ref,
                o.release_requested_at, e.status as event_status
           from ticketing.orders o join ticketing.events e on e.id = o.event_id
          where o.id = $1 and o.member_ref = $2 for update of o`,
        [orderId, memberRef]);
      const order = rows[0];
      if (!order) throw new PaymentError("Order not found", "order_not_found", 404);
      // A cancelled event is never paid for — not a new attempt, and not the
      // resumption of an open one. Checked here rather than beside the checkout
      // window, so it holds whether or not scanner timing is configured.
      if (order.event_status === "CANCELLED") {
        throw new PaymentError("This event has been cancelled, so it cannot be paid for.", "event_cancelled", 409);
      }
      if (order.status === "PAID" || order.status === "REFUNDED") {
        throw new PaymentError("This order is already paid", "already_paid", 409);
      }
      if (order.status === "RELEASED") {
        throw new PaymentError("This order was cancelled and its tickets returned", "order_released", 409);
      }
      if (order.release_requested_at) {
        throw new PaymentError("This order is being cancelled, so it cannot be paid", "release_in_progress", 409);
      }
      // Taking money is a promise to deliver a ticket. Without an issuer the
      // promise cannot be kept: the payment would succeed, issuance would fail
      // with `issuer_unavailable`, and the order would retry to exhaustion and
      // sit in the attention queue holding a real charge. So the refusal
      // belongs before the charge, not at issuance after it — checkout being
      // closed has to be a property of the server, not of nobody having tried.
      //
      // It sits HERE, after ownership, and not at the top of the method. A
      // member who does not own this order must still get the same 404 they
      // always did; availability of a service is not something to disclose
      // ahead of deciding whether the asker may see the order at all.
      if (this.tickets && this.tickets.issuerKind === "none") {
        throw new PaymentError(
          "Tickets cannot be issued on this instance, so payment is not accepted.",
          "fulfilment_unavailable", 503);
      }

      // Hosted Checkout is also a payable attempt, even before Stripe creates
      // its PaymentIntent. Never create a second direct intent beside it.
      const hosted = await client.query(`
        select 1 from ticketing.checkout_sessions
         where order_id = $1 and status = 'OPEN' limit 1`, [orderId]);
      if (hosted.rowCount > 0) {
        throw new PaymentError(
          "A Stripe checkout is already open for this order. Finish it or return to checkout.",
          "payment_attempt_conflict", 409);
      }

      // Reuse a live intent rather than creating a second one the customer
      // could also pay. The partial unique index enforces this independently.
      const live = await client.query(
        `select provider_intent_id, amount_pence from ticketing.payment_intents
          where order_id = $1 and status in ('REQUIRES_PAYMENT','PROCESSING')`, [orderId]);
      if (live.rowCount > 0) {
        // Repair: before 012 an intent could be recorded without its attempt
        // being opened (two transactions). Opening it here, under the same lock,
        // is a no-op when it is already open.
        await this.orders.openPaymentAttempt(client, orderId, memberRef,
          live.rows[0].provider_intent_id, { requestId });
        return { reuse: live.rows[0].provider_intent_id, order };
      }

      const { rows: attemptRows } = await client.query(
        "select count(*)::int as attempts from ticketing.payment_intents where order_id = $1", [orderId]);
      return { reuse: null, order, attempt: attemptRows[0].attempts + 1 };
    });

    if (claim.reuse) {
      // A second tab, or a retry. Fetch the existing intent's client secret from
      // the provider rather than storing it: a client secret is a bearer token
      // for that payment and has no business sitting in our database.
      await this.#requirePointsAttached(orderId, memberRef, requestId);
      const existing = await this.provider.getPaymentIntent(claim.reuse);
      return {
        provider: this.provider.kind,
        paymentIntentId: existing.id,
        clientSecret: existing.clientSecret ?? null,
        amountPence: claim.order.payable_pence,
        currency: claim.order.currency,
        reused: true,
      };
    }

    // Phase 2: the provider call, OUTSIDE the transaction. It is a network round
    // trip and the order row is locked inside one.
    const intent = await this.provider.createPaymentIntent({
      amountPence: claim.order.payable_pence,
      currency: claim.order.currency,
      orderRef: orderId,
      attempt: claim.attempt,
      metadata: { accqui_product: "events" },
    });

    if (intent.amountPence !== claim.order.payable_pence) {
      throw new PaymentError(
        "The provider created a payment for a different amount than the order",
        "amount_mismatch", 502);
    }

    // Phase 3: record the intent AND open the attempt IN ONE TRANSACTION. Until
    // 012 these were two, and a crash between them left a live, payable intent
    // on an order whose attempt was not open. No Rewards call happens in here:
    // the attempt's Rewards side is a queued sync, run just below.
    const opened = await this.#tx(async (client) => {
      await client.query(`
        insert into ticketing.payment_intents
          (order_id, provider, provider_intent_id, amount_pence, currency)
        values ($1, $2, $3, $4, $5)
        on conflict (provider_intent_id) do nothing
      `, [orderId, this.provider.kind === "stripe" ? "STRIPE" : "DEVELOPMENT",
        intent.id, claim.order.payable_pence, claim.order.currency]);
      await this.#audit(client, {
        action: "payment.intent_created", resourceRef: orderId, requestId,
        payload: { amountPence: claim.order.payable_pence, provider: this.provider.kind },
      });
      try {
        await this.orders.openPaymentAttempt(client, orderId, memberRef, intent.id, { requestId });
        return null;
      } catch (error) {
        // The order moved on while the provider was being called (for example a
        // release was requested). The intent is STILL recorded, as live, so the
        // release cannot complete while it could take money; its client secret
        // is not handed out.
        if (error instanceof OrderError) return error;
        throw error;
      }
    });
    if (opened) {
      // Another payment surface may have won the order lock while Stripe was
      // creating this intent. The secret is never returned. Cancel it now; if
      // Stripe cannot prove cancellation, keep the live row so inventory stays
      // held and recovery can reconcile it safely.
      try {
        const cancelled = await this.provider.cancelPaymentIntent(intent.id);
        if (cancelled.status === "canceled") {
          await this.pool.query(`update ticketing.payment_intents
             set status = 'CANCELLED', updated_at = now()
           where provider_intent_id = $1 and status = 'REQUIRES_PAYMENT'`, [intent.id]);
        }
      } catch { /* fail closed: the recorded live intent continues blocking release */ }
      throw new PaymentError(`The payment could not be started: ${opened.message}`, opened.code, 409);
    }
    await this.#faultHook("createIntent:after-local-commit");

    await this.#requirePointsAttached(orderId, memberRef, requestId);

    return {
      provider: this.provider.kind,
      paymentIntentId: intent.id,
      clientSecret: intent.clientSecret ?? null,
      amountPence: claim.order.payable_pence,
      currency: claim.order.currency,
      reused: false,
    };
  }

  /**
   * Start Stripe's hosted Checkout for the same frozen order.
   *
   * The hosted Session is itself the open payment attempt until Stripe tells
   * us, through a signed webhook, which PaymentIntent it created. The checkout
   * URL is returned but never stored: it is a bearer URL and does not belong in
   * the database or logs.
   */
  async createHostedCheckout({ orderId, memberRef, requestId }) {
    if (!this.provider || this.provider.kind !== "stripe"
      || typeof this.provider.createCheckoutSession !== "function") {
      throw new PaymentError("Stripe hosted checkout is not available on this instance",
        "hosted_checkout_unavailable", 503);
    }
    const configuredBase = this.env.EVENTS_WEBSITE_BASE_URL?.trim();
    if (!configuredBase || !/^https:\/\//i.test(configuredBase)) {
      throw new PaymentError("The secure website return address is not configured",
        "website_url_missing", 503);
    }
    const base = configuredBase.replace(/\/+$/, "");

    const claim = await this.#tx(async (client) => {
      const { rows } = await client.query(`
        select o.id, o.event_id, o.status, o.quantity, o.payable_pence, o.currency,
               o.points_hold_ref, o.member_ref, o.release_requested_at,
               e.status as event_status, e.title as event_title, e.starts_at, e.ends_at,
               e.timezone, e.venue_name, e.venue_city, c.email as contact_email
          from ticketing.orders o
          join ticketing.events e on e.id = o.event_id
          left join ticketing.order_delivery_contacts c on c.order_id = o.id
         where o.id = $1 and o.member_ref = $2 for update of o`, [orderId, memberRef]);
      const order = rows[0];
      if (!order) throw new PaymentError("Order not found", "order_not_found", 404);
      if (order.event_status === "CANCELLED") {
        throw new PaymentError("This event has been cancelled, so it cannot be paid for.",
          "event_cancelled", 409);
      }
      if (order.status === "PAID" || order.status === "REFUNDED") {
        throw new PaymentError("This order is already paid", "already_paid", 409);
      }
      if (order.status === "RELEASED") {
        throw new PaymentError("This order was cancelled and its tickets returned",
          "order_released", 409);
      }
      if (order.release_requested_at) {
        throw new PaymentError("This order is being cancelled, so it cannot be paid",
          "release_in_progress", 409);
      }
      if (this.tickets && this.tickets.issuerKind === "none") {
        throw new PaymentError("Tickets cannot be issued on this instance, so payment is not accepted.",
          "fulfilment_unavailable", 503);
      }

      const existing = await client.query(`
        select provider_session_id from ticketing.checkout_sessions
         where order_id = $1 and status = 'OPEN'`, [orderId]);
      if (existing.rowCount > 0) {
        await this.orders.openPaymentAttempt(client, orderId, memberRef,
          existing.rows[0].provider_session_id, { requestId });
        return { order, reuse: existing.rows[0].provider_session_id };
      }
      const liveIntent = await client.query(`
        select 1 from ticketing.payment_intents
         where order_id = $1 and status in ('REQUIRES_PAYMENT','PROCESSING')`, [orderId]);
      if (liveIntent.rowCount > 0) {
        throw new PaymentError(
          "A wallet or card payment is already open for this order. Finish it or return to checkout.",
          "payment_attempt_conflict", 409);
      }
      const { rows: attempts } = await client.query(`
        select (select count(*) from ticketing.payment_intents where order_id = $1)
             + (select count(*) from ticketing.checkout_sessions where order_id = $1) as count`, [orderId]);
      return { order, reuse: null, attempt: Number(attempts[0].count) + 1 };
    });

    if (claim.reuse) {
      const existing = await this.provider.getCheckoutSession(claim.reuse);
      if (existing.status === "open" && existing.url) {
        await this.#requirePointsAttached(orderId, memberRef, requestId);
        return { provider: "stripe", checkoutSessionId: existing.id, url: existing.url,
          amountPence: claim.order.payable_pence, currency: claim.order.currency, reused: true };
      }
      throw new PaymentError("This hosted checkout has closed. Return to the event and try again.",
        "checkout_session_closed", 409);
    }

    // Stripe requires hosted Sessions to remain open for at least 30 minutes.
    // Use 31 so request latency cannot take the value below Stripe's floor.
    const expiresAt = new Date(Date.now() + 31 * 60 * 1000);
    const start = new Intl.DateTimeFormat("en-GB", {
      weekday: "short", day: "numeric", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit", timeZone: claim.order.timezone,
    }).format(claim.order.starts_at);
    const venue = [claim.order.venue_name, claim.order.venue_city].filter(Boolean).join(", ");
    const session = await this.provider.createCheckoutSession({
      amountPence: claim.order.payable_pence,
      currency: claim.order.currency,
      orderRef: orderId,
      attempt: claim.attempt,
      productName: claim.order.event_title,
      description: `${claim.order.quantity} × Standard ticket · ${start} · ${venue}`,
      imageUrl: `${base}/events/${encodeURIComponent(claim.order.event_id)}/hero.png`,
      customText: "Tickets are issued after payment is confirmed. Email delivery is a separate step. Booking and refund support: support@accqui.com",
      customerEmail: claim.order.contact_email,
      successUrl: `${base}/events/${encodeURIComponent(claim.order.event_id)}/confirmation?order=${encodeURIComponent(orderId)}&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${base}/events/${encodeURIComponent(claim.order.event_id)}/pay?order=${encodeURIComponent(orderId)}`,
      expiresAt,
    });
    if (session.amountPence !== claim.order.payable_pence || session.currency !== claim.order.currency) {
      await this.provider.expireCheckoutSession(session.id).catch(() => {});
      throw new PaymentError("Stripe created hosted checkout for a different amount than the order",
        "amount_mismatch", 502);
    }

    const opened = await this.#tx(async (client) => {
      await client.query(`
        insert into ticketing.checkout_sessions
          (order_id, provider_session_id, amount_pence, currency, expires_at)
        values ($1, $2, $3, $4, $5)
        on conflict (provider_session_id) do nothing`,
      [orderId, session.id, claim.order.payable_pence, claim.order.currency, session.expiresAt]);
      await this.#audit(client, { action: "payment.checkout_session_created", resourceRef: orderId,
        requestId, payload: { amountPence: claim.order.payable_pence, provider: "stripe" } });
      try {
        await this.orders.openPaymentAttempt(client, orderId, memberRef, session.id, { requestId });
        return null;
      } catch (error) {
        if (error instanceof OrderError) return error;
        throw error;
      }
    });
    if (opened) {
      // The URL is not handed out when the order moved on. Expire the orphaned
      // hosted session so it cannot later be discovered and paid.
      const expired = await this.provider.expireCheckoutSession(session.id).catch(() => null);
      if (expired?.status === "expired") {
        await this.pool.query(`update ticketing.checkout_sessions
           set status = 'EXPIRED', updated_at = now()
         where provider_session_id = $1 and status = 'OPEN'`, [session.id]);
      }
      throw new PaymentError(`Hosted checkout could not be started: ${opened.message}`,
        opened.code, 409);
    }
    await this.#requirePointsAttached(orderId, memberRef, requestId);
    return { provider: "stripe", checkoutSessionId: session.id, url: session.url,
      amountPence: claim.order.payable_pence, currency: claim.order.currency, reused: false };
  }

  async #handleCheckoutSessionWebhook({ eventId, eventType, object, providerCreatedAt }) {
    const sessionId = typeof object.id === "string" ? object.id : null;
    const intentId = typeof object.payment_intent === "string"
      ? object.payment_intent : object.payment_intent?.id ?? null;
    return this.#tx(async (client) => {
      const claimed = await client.query(`
        insert into ticketing.payment_events
          (provider_event_id, event_type, provider_intent_id, provider_created_at, outcome)
        values ($1, $2, $3, $4, 'APPLIED')
        on conflict (provider_event_id) do nothing returning id`,
      [eventId, eventType, intentId, providerCreatedAt.toISOString()]);
      if (claimed.rowCount === 0) return { status: "duplicate", eventId, eventType };
      const record = async (outcome, detail) => {
        if (outcome === "APPLIED") return;
        await client.query(`
          insert into ticketing.payment_events
            (provider_event_id, event_type, provider_intent_id, provider_created_at, outcome, detail)
          values ($1, $2, $3, $4, $5, $6)`,
        [`${eventId}:${outcome}`, eventType, intentId, providerCreatedAt.toISOString(), outcome, detail]);
      };
      if (!sessionId) {
        await record("ESCALATED", "checkout event carries no session id");
        return { status: "escalated", eventId, eventType };
      }
      const { rows } = await client.query(`
        select s.*, o.member_ref, o.payable_pence, o.currency as order_currency,
               o.status as order_status, o.payment_attempt_ref
          from ticketing.checkout_sessions s
          join ticketing.orders o on o.id = s.order_id
         where s.provider_session_id = $1 for update of s, o`, [sessionId]);
      const session = rows[0];
      if (!session) {
        await record("ESCALATED", "no hosted checkout row for this provider session");
        return { status: "escalated", eventId, eventType };
      }

      if (eventType === "checkout.session.expired") {
        if (session.status === "OPEN") {
          await client.query(`update ticketing.checkout_sessions
             set status = 'EXPIRED', updated_at = now() where id = $1`, [session.id]);
          await client.query(`
            insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
            values ('RELEASE_POINTS_HOLD', $1, $2, $3)
            on conflict (dedupe_key) do nothing`,
          [session.order_id, `clear-checkout:${sessionId}`,
            JSON.stringify({ memberRef: session.member_ref, paymentIntentId: sessionId })]);
        }
        return { status: "applied", eventId, eventType, action: "attempt_cleared" };
      }

      if (eventType !== "checkout.session.completed" && eventType !== "checkout.session.async_payment_succeeded") {
        await record("IGNORED", "checkout event type is not part of this integration");
        return { status: "ignored", eventId, eventType };
      }
      const orderRef = object.client_reference_id ?? object.metadata?.order_ref;
      const received = Number(object.amount_total);
      const currency = String(object.currency ?? "").toUpperCase();
      if (orderRef !== session.order_id || !intentId || object.payment_status !== "paid") {
        await record("ESCALATED", "hosted checkout completion is missing its paid order or PaymentIntent");
        return { status: "escalated", eventId, eventType };
      }
      if (!Number.isSafeInteger(received) || received !== session.payable_pence
        || received !== session.amount_pence || currency !== session.order_currency) {
        await record("ESCALATED", `hosted checkout amount or currency does not match order ${session.order_id}`);
        return { status: "escalated", eventId, eventType };
      }

      await client.query(`
        insert into ticketing.payment_intents
          (order_id, provider, provider_intent_id, status, amount_pence, currency,
           amount_received_pence, last_event_at)
        values ($1, 'STRIPE', $2, 'SUCCEEDED', $3, $4, $3, $5)
        on conflict (provider_intent_id) do update
          set status = 'SUCCEEDED', amount_received_pence = excluded.amount_received_pence,
              last_event_at = greatest(
                coalesce(ticketing.payment_intents.last_event_at, excluded.last_event_at),
                excluded.last_event_at),
              updated_at = now()`,
      [session.order_id, intentId, received, currency, providerCreatedAt.toISOString()]);
      await client.query(`update ticketing.checkout_sessions
         set status = 'COMPLETE', provider_intent_id = $2, updated_at = now() where id = $1`,
      [session.id, intentId]);
      // The hosted Session was the attempt reference before Stripe created the
      // intent. Repoint it atomically so settlement and recovery now name the
      // actual payment. A different reference is a contradiction, not a row to
      // overwrite.
      const rewired = await client.query(`update ticketing.orders
         set payment_attempt_ref = $2
       where id = $1 and status = 'PENDING_PAYMENT' and payment_attempt_ref = $3`,
      [session.order_id, intentId, sessionId]);
      if (rewired.rowCount === 0 && session.order_status !== "PAID"
        && session.payment_attempt_ref !== intentId) {
        await record("ESCALATED", "order no longer names this hosted checkout attempt");
        return { status: "escalated", eventId, eventType };
      }
      await client.query(`
        insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
        values ('SETTLE_ORDER', $1, $2, $3) on conflict (dedupe_key) do nothing`,
      [session.order_id, `settle:${intentId}`,
        JSON.stringify({ memberRef: session.member_ref, paymentIntentId: intentId })]);
      return { status: "applied", eventId, eventType, action: "settle_enqueued" };
    });
  }

  /**
   * Handle an inbound webhook.
   *
   * Returns a result rather than throwing for business outcomes, because the
   * provider must be told 200 for anything we have durably recorded — including
   * events we deliberately ignored. Throwing would earn a retry we do not want.
   *
   * Signature failures DO throw: an unverified delivery is not ours to acknowledge.
   */
  async handleWebhook({ rawBody, signatureHeader, now = new Date() }) {
    if (!this.webhookSecret) {
      throw new PaymentError(
        "No webhook signing secret is configured, so deliveries cannot be verified",
        "webhook_not_configured", 503);
    }
    // Verified against the RAW bytes. Re-serialised JSON would not match.
    const event = verifyStripeSignature(rawBody, signatureHeader, this.webhookSecret, { now });

    const eventId = event?.id;
    const eventType = event?.type;
    if (typeof eventId !== "string" || typeof eventType !== "string") {
      throw new PaymentError("Webhook payload is not an event", "invalid_request", 400);
    }
    const object = event?.data?.object ?? {};
    // WHICH PAYMENT THIS IS ABOUT. For payment_intent.* events the object IS the
    // intent. For charge.* and charge.dispute.* events the object is a charge
    // (ch_…) or a dispute (dp_…) that REFERENCES the intent in `payment_intent`
    // (a string, or an object if expanded). Reading `object.id` for those was a
    // bug found in the first real Stripe test payment (16 Sep 2026): every
    // payment's charge.succeeded was filed as "a payment we have no record of"
    // and escalated, and a real refund or dispute would have been escalated
    // for the wrong reason.
    //
    // Verified against Stripe's documented event types AND real test-mode
    // payloads (API version 2026-08-26.dahlia, 16 Sep 2026):
    //   payment_intent.*                          data.object = payment_intent (pi_)
    //   charge.succeeded|updated|refunded|...     data.object = charge (ch_), payment_intent string
    //   charge.refund.updated, refund.*           data.object = refund (re_), payment_intent string
    //   charge.dispute.*                          data.object = dispute (du_), payment_intent string,
    //                                             documented NULLABLE
    const type = typeof eventType === "string" ? eventType : "";
    const family = type.startsWith("payment_intent.") ? "intent"
      : type === "charge.refunded" || type.startsWith("charge.refund.") || type.startsWith("refund.") ? "refund"
        : type.startsWith("charge.dispute.") ? "dispute"
          : type.startsWith("charge.") ? "charge"
            : "other";
    const referenced = typeof object.payment_intent === "string"
      ? object.payment_intent
      : typeof object.payment_intent?.id === "string" ? object.payment_intent.id : null;
    const intentId = family === "intent"
      ? (typeof object.id === "string" ? object.id : null)
      : family === "other" ? null : referenced;
    const isChargeLike = family === "charge" || family === "refund" || family === "dispute";
    const providerCreatedAt = new Date((Number(event.created) || Math.floor(now.getTime() / 1000)) * 1000);

    if (type.startsWith("checkout.session.")) {
      return this.#handleCheckoutSessionWebhook({ eventId, eventType, object, providerCreatedAt });
    }

    return this.#tx(async (client) => {
      // DUPLICATE DELIVERY. Providers retry, and they retry the same event id.
      // Winning this insert is the right to process; losing it means somebody
      // already did.
      const claimed = await client.query(`
        insert into ticketing.payment_events
          (provider_event_id, event_type, provider_intent_id, provider_created_at, outcome)
        values ($1, $2, $3, $4, 'APPLIED')
        on conflict (provider_event_id) do nothing
        returning id
      `, [eventId, eventType, intentId, providerCreatedAt.toISOString()]);
      if (claimed.rowCount === 0) {
        return { status: "duplicate", eventId, eventType };
      }

      const record = async (outcome, detail) => {
        // payment_events is append-only, so the outcome is recorded as a second
        // row rather than by editing the first. The history of what we decided
        // about a payment is not something to overwrite.
        if (outcome === "APPLIED") return;
        await client.query(`
          insert into ticketing.payment_events
            (provider_event_id, event_type, provider_intent_id, provider_created_at, outcome, detail)
          values ($1, $2, $3, $4, $5, $6)
        `, [`${eventId}:${outcome}`, eventType, intentId, providerCreatedAt.toISOString(),
          outcome, detail ?? null]);
      };

      if (!intentId) {
        // Money moving back, or a chargeback, that cannot be matched to a
        // payment of ours is exactly what a person must see. Anything else
        // with no payment intent is outside this integration.
        if (family === "refund" || family === "dispute") {
          await record("ESCALATED", `${eventType} carries no payment_intent, so it cannot be matched to an order`);
          return { status: "escalated", eventId, eventType };
        }
        await record("IGNORED", family === "other"
          ? "event type is not part of this integration" : "event carries no payment intent id");
        return { status: "ignored", eventId, eventType };
      }

      const { rows } = await client.query(
        `select p.*, o.member_ref, o.payable_pence, o.status as order_status, o.points_hold_ref
           from ticketing.payment_intents p
           join ticketing.orders o on o.id = p.order_id
          where p.provider_intent_id = $1 for update of p`, [intentId]);
      const intent = rows[0];
      if (!intent) {
        // Checkout creates its PaymentIntent after Accqui opens the Session. In
        // the normal Stripe delivery order, payment_intent.succeeded can arrive
        // before checkout.session.completed has supplied that id to us. The
        // completed Session is the event that binds the provider intent to the
        // exact frozen Accqui order, so defer rather than producing a false
        // incident. Its signed webhook will insert and settle the intent.
        if (family === "intent" && typeof object.metadata?.order_ref === "string") {
          const pendingCheckout = await client.query(`
            select 1 from ticketing.checkout_sessions
             where order_id = $1 and status = 'OPEN' limit 1`, [object.metadata.order_ref]);
          if (pendingCheckout.rowCount > 0) {
            await record("IGNORED", "awaiting checkout.session.completed to bind this intent to its order");
            return { status: "ignored", eventId, eventType };
          }
        }
        // A payment we have no record of. Possibly another integration on the
        // same account. Recorded and escalated rather than guessed at.
        await record("ESCALATED", "no payment intent row for this provider id");
        return { status: "escalated", eventId, eventType };
      }

      // CHARGE AND DISPUTE EVENTS are decided before the ordering checks below.
      // They say nothing about the intent's own lifecycle, so they must not move
      // `last_event_at`, and they must never be discarded as "stale": a refund
      // or dispute arrives AFTER the payment succeeded by definition.
      if (isChargeLike) {
        // ESCALATION IS NOT HANDLING. These land in the staff attention queue
        // because the refund / dispute workflow does NOT exist: no ticket is
        // invalidated, no points are reversed, no order changes state.
        if (family === "refund") {
          await record("ESCALATED", `${eventType}: a refund moved money; refund handling (ticket invalidation, `
            + "points reversal, order state) is not implemented");
          return { status: "escalated", eventId, eventType };
        }
        if (family === "dispute") {
          await record("ESCALATED", `${eventType}: a dispute on this payment; dispute handling is not implemented`);
          return { status: "escalated", eventId, eventType };
        }
        // charge.succeeded, charge.updated, charge.captured …: informational.
        // Settlement follows payment_intent.succeeded and only that.
        await record("IGNORED", "informational charge event; settlement follows payment_intent.succeeded");
        return { status: "ignored", eventId, eventType };
      }

      // A SUCCESS FOR AN INTENT WE CANCELLED. Stripe treats `canceled` as
      // terminal, so this should be impossible; if it happens, money may have
      // moved for an order whose seat may already be back on sale. Escalated
      // for a person — never settled, never ignored.
      if (intent.status === "CANCELLED" && eventType === "payment_intent.succeeded") {
        await record("ESCALATED", "success reported for an intent recorded as cancelled");
        return { status: "escalated", eventId, eventType };
      }

      // OUT OF ORDER. Delivery order says nothing about event order, so compare
      // the provider's own timestamps. A late `processing` must not overwrite a
      // `succeeded`.
      //
      // STRICTLY OLDER only. Stripe's `created` has one-second resolution, so a
      // decline and a successful retry routinely share a timestamp; treating
      // "equal" as stale (as this did until 16 Sep 2026) could discard the
      // success. Duplicates are caught by event id, and the terminal checks
      // below protect a finished intent whatever the timestamps say.
      if (intent.last_event_at && providerCreatedAt < intent.last_event_at) {
        await record("STALE", `event predates the last applied event for ${intentId}`);
        return { status: "stale", eventId, eventType };
      }
      // And terminal really is terminal, regardless of timestamps.
      if (intent.status === "SUCCEEDED" && eventType !== "payment_intent.succeeded") {
        await record("STALE", "the payment already succeeded");
        return { status: "stale", eventId, eventType };
      }
      if (intent.status === "CANCELLED") {
        await record("STALE", "the payment attempt was already cancelled");
        return { status: "stale", eventId, eventType };
      }

      switch (eventType) {
        case "payment_intent.succeeded": {
          const received = Number(object.amount_received ?? object.amount);
          // THE AMOUNT CHECK. What the provider says it collected must equal the
          // order's frozen price. Anything else is escalated rather than settled.
          if (!Number.isSafeInteger(received) || received !== intent.payable_pence) {
            await record("ESCALATED",
              `collected ${received} but the order is ${intent.payable_pence}`);
            return { status: "escalated", eventId, eventType };
          }
          if (intent.status === "SUCCEEDED") {
            await record("STALE", "already recorded as succeeded");
            return { status: "stale", eventId, eventType };
          }
          await client.query(`
            update ticketing.payment_intents
               set status = 'SUCCEEDED', amount_received_pence = $2,
                   last_event_at = $3, updated_at = now()
             where id = $1
          `, [intent.id, received, providerCreatedAt.toISOString()]);

          // The work, not done here. Enqueued so a Rewards outage delays
          // settlement instead of losing it.
          await client.query(`
            insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
            values ('SETTLE_ORDER', $1, $2, $3)
            on conflict (dedupe_key) do nothing
          `, [intent.order_id, `settle:${intentId}`,
            JSON.stringify({ memberRef: intent.member_ref, paymentIntentId: intentId })]);
          return { status: "applied", eventId, eventType, action: "settle_enqueued" };
        }

        case "payment_intent.processing": {
          await client.query(`
            update ticketing.payment_intents
               set status = 'PROCESSING', last_event_at = $2, updated_at = now()
             where id = $1
          `, [intent.id, providerCreatedAt.toISOString()]);
          // Nothing is released. The outcome is unknown and unknown means wait.
          return { status: "applied", eventId, eventType, action: "none" };
        }

        case "payment_intent.payment_failed": {
          // A DECLINE IS NOT THE END OF THE ATTEMPT. Stripe returns the intent to
          // `requires_payment_method` and the SAME intent can still be paid —
          // verified against Stripe test mode on 16 Sep 2026. So the attempt stays
          // open, the seat and points stay held, a retry reuses this intent, and
          // release stays refused until the attempt is cancelled with Stripe.
          //
          // Until 16 Sep 2026 this marked the intent FAILED and cleared the
          // attempt, which let an order be released while its intent could still
          // take money.
          await client.query(`
            update ticketing.payment_intents
               set status = 'REQUIRES_PAYMENT', failure_code = $2, last_event_at = $3, updated_at = now()
             where id = $1
          `, [intent.id, object.last_payment_error?.code ?? null, providerCreatedAt.toISOString()]);
          return { status: "applied", eventId, eventType, action: "retry_allowed" };
        }

        case "payment_intent.canceled": {
          await client.query(`
            update ticketing.payment_intents
               set status = 'CANCELLED', last_event_at = $2, updated_at = now()
             where id = $1
          `, [intent.id, providerCreatedAt.toISOString()]);

          // The attempt is definitively over: Stripe will never let a cancelled
          // intent succeed. The order goes back to RESERVED. THE SEAT AND THE
          // POINTS ARE NOT RELEASED here; releasing them is a separate, stated
          // decision (release), which re-checks the provider first.
          await client.query(`
            insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
            values ('RELEASE_POINTS_HOLD', $1, $2, $3)
            on conflict (dedupe_key) do nothing
          `, [intent.order_id, `clear-attempt:${intentId}`,
            JSON.stringify({ memberRef: intent.member_ref, paymentIntentId: intentId })]);
          return { status: "applied", eventId, eventType, action: "attempt_cleared" };
        }

        default:
          await record("IGNORED", "event type is not part of this integration");
          return { status: "ignored", eventId, eventType };
      }
    });
  }

  /**
   * Work off the outbox.
   *
   * At-least-once. Every action it performs is idempotent, which is what makes
   * that safe: settling twice commits the same inventory move once and redeems
   * the same points hold once.
   */
  async drainOutbox({ limit = 20, now, orderId } = {}) {
    const claimed = await this.#tx(async (client) => {
      // ONE CLOCK FOR THE QUEUE, and it is the database's. `next_attempt_at` is
      // written with the database's now(), so comparing it against the caller's
      // clock means a row scheduled for "now" can be invisible for however far
      // the two have drifted. Passing `now` explicitly is for tests that want a
      // specific instant; everything else uses the clock that wrote the row.
      //
      // `skip locked` so two drainers never fight over the same item, and an
      // optional order filter so an operator can work one stuck order without
      // draining the whole queue.
      const { rows } = await client.query(`
        select id, kind, order_id, payload, attempts
          from ticketing.outbox
         where status = 'PENDING'
           and next_attempt_at <= coalesce($1::timestamptz, now())
           and ($3::uuid is null or order_id = $3)
         order by next_attempt_at asc
         for update skip locked
         limit $2
      `, [now ? now.toISOString() : null, Math.min(Math.max(limit, 1), 100), orderId ?? null]);

      // ── THE LEASE, and why `skip locked` alone is not enough ──────────────
      // The row lock lives only as long as THIS transaction, which commits in a
      // moment — before any of the work runs. So `skip locked` stops two
      // drainers selecting the same row in the same instant, and stops nothing
      // at all a millisecond later: a second worker would happily claim an item
      // the first is still performing.
      //
      // That was harmless while the only drainer was a staff HTTP call. It is
      // not harmless now that a worker process exists and several may run. The
      // actions are all idempotent, so a double run does not corrupt anything —
      // but it does mean two processes calling Rewards about one order at once,
      // which is precisely the kind of concurrency that makes "what is actually
      // held for this order" hard to answer.
      //
      // So pushing `next_attempt_at` forward claims the item for a while. A
      // worker that dies mid-item does not strand it: the lease expires and the
      // next drain picks it up, which is the behaviour we want and the reason
      // this is a lease rather than a flag.
      //
      // AND A FENCE. A lease hides the item; it does not stop the worker that
      // claimed it, which may be paused rather than dead. Each claim takes a
      // fresh `lease_token` and every later write to the item names it, so a
      // worker that outlives its lease cannot overwrite the outcome recorded by
      // the worker that took over, nor put a finished item back in the queue.
      if (rows.length === 0) return rows;
      const { rows: tokens } = await client.query(`
        update ticketing.outbox
           set lease_token = gen_random_uuid(),
               next_attempt_at = case when $3 then now() + make_interval(secs => $2) else next_attempt_at end
         where id = any($1::uuid[])
        returning id, lease_token
      `, [rows.map((row) => row.id), leaseSeconds(this.env), !now]);
      const tokenOf = new Map(tokens.map((t) => [t.id, t.lease_token]));
      return rows.map((row) => ({ ...row, lease_token: tokenOf.get(row.id) }));
    });

    const results = [];
    for (const item of claimed) {
      try {
        await this.#perform(item);
        await this.#faultHook(`drain:after-perform:${item.kind}`);
        const finished = await this.pool.query(
          "update ticketing.outbox set status = 'DONE', completed_at = now()"
          // Not PENDING-only: the perform itself may have closed its own item
          // (a sync closes every item it satisfied). The token is the fence.
          + " where id = $1 and lease_token = $2 and status <> 'ABANDONED'",
          [item.id, item.lease_token]);
        results.push({ id: item.id, kind: item.kind, outcome: finished.rowCount > 0 ? "done" : "fenced" });
      } catch (error) {
        const attempts = item.attempts + 1;
        // A TERMINAL error is a contradiction between this service and Rewards:
        // the same request will be refused the same way for ever, so retrying it
        // twelve times only delays the moment a person sees it. It is abandoned
        // at once, which is what puts it in the attention queue. Everything else
        // — Rewards unreachable, a lost response, a database blip — stays
        // retryable, because "we do not know yet" is not "we know it failed".
        const abandon = error?.terminal === true || attempts >= MAX_OUTBOX_ATTEMPTS;
        // Fenced first: if another worker has taken this item over (or finished
        // it), this worker's failure is not recorded and has no side effects.
        const failed = await this.pool.query(`
          update ticketing.outbox
             set attempts = $2, last_error = $3, status = $4,
                 next_attempt_at = now() + make_interval(secs => $5)
           where id = $1 and lease_token = $6 and status = 'PENDING'
        `, [item.id, attempts, String(error.message).slice(0, 1000),
          abandon ? "ABANDONED" : "PENDING", backoffSeconds(attempts), item.lease_token]);
        if (failed.rowCount === 0) {
          results.push({ id: item.id, kind: item.kind, outcome: "fenced", error: error.message });
          continue;
        }
        // What abandonment MEANS depends on what was being abandoned, and the
        // difference is the whole point:
        //
        //   SETTLE_ORDER — money moved and the order did not finish. Nothing is
        //     released; a person must look. Doing something automatic here is
        //     exactly wrong.
        //
        //   COMPLETE_POINTS_HOLD — twelve failures mean we do not know what
        //     Rewards did, NOT that it did nothing. A `reserve` that succeeded
        //     and lost its response looks identical from here. So this hands
        //     over to RECONCILE_POINTS_HOLD, which asks Rewards what it is
        //     actually holding. It does NOT release the seat: releasing on an
        //     unknown outcome is how a member's points get stranded against an
        //     order nothing is looking at any more.
        //
        //   RECONCILE_POINTS_HOLD — we could not even establish the external
        //     state. Nothing is released, at all. The seat stays held and a
        //     person sees it in the attention queue. Holding a seat too long is
        //     a service problem; stranding somebody's points is a ledger
        //     problem, and the ledger wins.
        //   SYNC_POINTS_HOLD — Rewards could not be brought in line, or reports
        //     something contradicting this order. Nothing is released and
        //     nothing is rewritten; a person sees it in the attention queue.
        //     A contradiction abandons on the FIRST failure rather than the
        //     twelfth: repeating a question whose answer cannot change wastes
        //     the only thing that matters here, which is the time before
        //     somebody looks.
        // DELIVER_TICKETS — the delivery is recorded as FAILED. The tickets are
        //   not touched: a failed email is never lost entitlement.
        if (abandon && item.kind === "DELIVER_TICKETS" && this.tickets) {
          await this.tickets.markDeliveryAbandoned(item.order_id).catch(() => {});
        }
        if (abandon && item.kind === "COMPLETE_POINTS_HOLD") {
          await this.pool.query(`
            insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
            values ('RECONCILE_POINTS_HOLD', $1, $2, $3)
            on conflict (dedupe_key) do nothing
          `, [item.order_id, `reconcile:${item.order_id}`, JSON.stringify({
            memberRef: (item.payload ?? {}).memberRef, reason: "hold_unreachable",
          })]).catch(() => {});
        }
        results.push({ id: item.id, kind: item.kind, outcome: abandon ? "abandoned" : "retry",
          error: error.message });
      }
    }
    return results;
  }

  async #perform(item) {
    const payload = item.payload ?? {};
    if (item.kind === "SETTLE_ORDER") {
      // Idempotent: markPaid returns the paid order unchanged on a replay, and
      // the Rewards redeem inside it is idempotent too.
      await this.orders.markPaid(item.order_id, payload.memberRef,
        payload.paymentIntentId, { requestId: `outbox:${item.id}` });
      // Issuance is its own durable item, enqueued only from a settlement that
      // came from an observed payment. If this insert fails the settle item is
      // retried, and markPaid is idempotent, so the intent cannot be lost
      // between the two.
      await this.pool.query(`
        insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
        values ('ISSUE_TICKETS', $1, $2, '{}'::jsonb)
        on conflict (dedupe_key) do nothing
      `, [item.order_id, `issue:${item.order_id}`]);
      return;
    }
    if (item.kind === "ISSUE_TICKETS") {
      if (!this.tickets) throw new Error("Ticket issuance is not available on this instance");
      await this.tickets.issueForOrder({ orderId: item.order_id, requestId: `outbox:${item.id}` });
      return;
    }
    if (item.kind === "DELIVER_TICKETS") {
      if (!this.tickets) throw new Error("Ticket delivery is not available on this instance");
      await this.tickets.deliver({ orderId: item.order_id });
      return;
    }
    if (item.kind === "COMPLETE_POINTS_HOLD") {
      // Idempotent: an order already HELD returns immediately, and the Rewards
      // hold is keyed on the order id so a second attempt adopts the first
      // one's hold rather than taking another.
      await this.orders.completePointsHold({
        orderId: item.order_id, memberRef: payload.memberRef,
        requestId: `outbox:${item.id}`,
      }).catch((error) => {
        // Released (or being released) first: nothing to hold. Any hold that
        // landed anyway is found by the release's verification.
        if (error.code === "order_released") return;
        throw error;
      });
      return;
    }
    if (item.kind === "SYNC_POINTS_HOLD") {
      // Inspect Rewards, apply only what differs from the order's desired state,
      // record by compare-and-set. Throws on an unknown outcome or a
      // contradiction, which keeps the item queued and, eventually, visible.
      await this.orders.syncPointsHold({
        orderId: item.order_id, memberRef: payload.memberRef, requestId: `outbox:${item.id}` });
      return;
    }
    if (item.kind === "RECONCILE_POINTS_HOLD") {
      // Asks Rewards what it holds for an order that never became payable,
      // releases that hold if there is one, and only then returns the seat.
      // THROWS when the answer cannot be established — which is what keeps the
      // item queued instead of resolving an unknown by acting on it.
      await this.orders.resolveUnheldOrder({
        orderId: item.order_id, memberRef: payload.memberRef,
        requestId: `outbox:${item.id}`, reason: payload.reason ?? "reconciliation",
      });
      return;
    }
    if (item.kind === "RELEASE_POINTS_HOLD") {
      // Misleadingly named for history's sake: this CLEARS the payment attempt.
      // It does not release points, and it must not — the customer may pay again.
      await this.orders.clearPaymentAttempt(item.order_id, payload.memberRef,
        { requestId: `outbox:${item.id}`, paymentAttemptRef: payload.paymentIntentId }).catch((error) => {
        if (error.code === "no_payment_attempt") return;  // already cleared
        throw error;
      });
      return;
    }
    throw new Error(`Unknown outbox kind ${item.kind}`);
  }

  /**
   * Reconcile an order against the provider.
   *
   * The recovery path when a webhook never arrived at all. Stripe is
   * authoritative about its own payments, so this asks rather than assumes —
   * and it never releases anything.
   */
  async reconcile({ orderId, memberRef, requestId, now = new Date() }) {
    if (!this.provider) {
      throw new PaymentError("Payments are not configured on this instance", "payments_unavailable", 503);
    }
    const { rows } = await this.pool.query(
      `select p.provider_intent_id, p.status, p.amount_pence, o.payable_pence, o.member_ref
         from ticketing.payment_intents p
         join ticketing.orders o on o.id = p.order_id
        where p.order_id = $1 and o.member_ref = $2
        order by p.created_at desc limit 1`, [orderId, memberRef]);
    const intent = rows[0];
    if (!intent) return { status: "no_payment" };

    const remote = await this.provider.getPaymentIntent(intent.provider_intent_id);
    if (remote.status === "succeeded" && intent.status !== "SUCCEEDED") {
      if (remote.amountReceivedPence !== intent.payable_pence) {
        return { status: "escalated", reason: "amount_mismatch" };
      }
      await this.#tx(async (client) => {
        await client.query(
          `update ticketing.payment_intents set status = 'SUCCEEDED',
             amount_received_pence = $2, last_event_at = $3, updated_at = now() where provider_intent_id = $1`,
          [intent.provider_intent_id, remote.amountReceivedPence, now.toISOString()]);
        await client.query(`
          insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
          values ('SETTLE_ORDER', $1, $2, $3) on conflict (dedupe_key) do nothing
        `, [orderId, `settle:${intent.provider_intent_id}`,
          JSON.stringify({ memberRef, paymentIntentId: intent.provider_intent_id })]);
        await this.#audit(client, {
          action: "payment.reconciled", resourceRef: orderId, requestId,
          payload: { providerStatus: remote.status },
        });
      });
      return { status: "settled_from_provider" };
    }
    return { status: "in_sync", providerStatus: remote.status, recordedStatus: intent.status };
  }

  /**
   * Ask the provider about an order's latest payment WITHOUT writing anything.
   * Used where the caller may not write payment records (the worker, at a
   * checkout deadline). A reported success is returned, not recorded.
   */
  async inspect({ orderId }) {
    if (!this.provider) {
      throw new PaymentError("Payments are not configured on this instance", "payments_unavailable", 503);
    }
    const { rows } = await this.pool.query(
      `select p.provider_intent_id, p.status, o.payable_pence
         from ticketing.payment_intents p join ticketing.orders o on o.id = p.order_id
        where p.order_id = $1 order by p.created_at desc limit 1`, [orderId]);
    const intent = rows[0];
    if (!intent) return { status: "no_payment" };
    const remote = await this.provider.getPaymentIntent(intent.provider_intent_id);
    if (remote.status === "succeeded" && intent.status !== "SUCCEEDED") {
      return { status: remote.amountReceivedPence === intent.payable_pence ? "provider_succeeded_unrecorded" : "escalated",
        providerStatus: remote.status };
    }
    return { status: "in_sync", providerStatus: remote.status, recordedStatus: intent.status };
  }

  /**
   * DEVELOPMENT ONLY. Drive the simulated provider to an outcome and deliver the
   * webhook it would have sent — SIGNED, and through `handleWebhook`, so nothing
   * about the receiving path is bypassed.
   *
   * Refuses unless the provider is the simulator. With a real key configured
   * there is a real payment to complete, and a route that could fabricate a
   * settlement would be a way to mark orders paid for free.
   */
  async simulateForDevelopment({ orderId, memberRef, outcome, requestId, now = new Date() }) {
    if (!this.provider || this.provider.kind !== "development") {
      throw new PaymentError("Payment simulation is only available with the development provider",
        "simulation_unavailable", 403);
    }
    const { rows } = await this.pool.query(
      `select p.provider_intent_id, o.payable_pence
         from ticketing.payment_intents p
         join ticketing.orders o on o.id = p.order_id
        where p.order_id = $1 and o.member_ref = $2
          and p.status in ('REQUIRES_PAYMENT','PROCESSING')
        order by p.created_at desc limit 1`, [orderId, memberRef]);
    const intent = rows[0];
    if (!intent) throw new PaymentError("No open payment for this order", "no_open_payment", 409);

    const simulated = this.provider.simulate(intent.provider_intent_id, outcome);
    const type = {
      succeeded: "payment_intent.succeeded",
      failed: "payment_intent.payment_failed",
      processing: "payment_intent.processing",
      canceled: "payment_intent.canceled",
    }[outcome];
    if (!type) throw new PaymentError(`Unknown simulated outcome ${outcome}`, "invalid_request", 400);

    const event = {
      id: `evt_dev_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
      type,
      created: Math.floor(now.getTime() / 1000),
      data: {
        object: {
          id: intent.provider_intent_id,
          amount_received: outcome === "succeeded" ? intent.payable_pence : 0,
          ...(simulated.failureCode ? { last_payment_error: { code: simulated.failureCode } } : {}),
        },
      },
    };
    const raw = Buffer.from(JSON.stringify(event), "utf8");
    const timestamp = Math.floor(now.getTime() / 1000);
    const signature = createHmac("sha256", this.webhookSecret)
      .update(Buffer.concat([Buffer.from(`${timestamp}.`, "utf8"), raw])).digest("hex");

    const result = await this.handleWebhook({
      rawBody: raw, signatureHeader: `t=${timestamp},v1=${signature}`, now });
    // Drained inline so the demonstration is a single click; production drains
    // on a schedule, and the work is the same either way. Settlement enqueues
    // issuance, which enqueues delivery, so a few passes follow the chain; each
    // pass is the ordinary drain and anything still failing stays queued.
    const processed = [];
    for (let pass = 0; pass < 3; pass += 1) {
      const batch = await this.drainOutbox({ orderId });
      processed.push(...batch);
      if (batch.length === 0 || batch.some((item) => item.outcome !== "done")) break;
    }
    return { simulated: outcome, webhook: result, processed, requestId };
  }

  /**
   * STAFF: cancel an order's open payment attempt through the provider, and
   * establish from the provider — not from our own rows — whether it can still
   * succeed.
   *
   * For each intent not already recorded SUCCEEDED or CANCELLED:
   *   1. ask the provider to cancel it (Stripe: POST /v1/payment_intents/:id/cancel);
   *      a refusal is not trusted either way, it is followed by step 2;
   *   2. RETRIEVE it and act only on what the provider now reports:
   *        canceled  -> recorded CANCELLED (same effect and dedupe key as the
   *                     payment_intent.canceled webhook, so a late webhook is a
   *                     no-op), attempt cleared, seat and points KEPT;
   *        succeeded -> the race was lost: recorded and settled exactly like a
   *                     success webhook (amount-checked). Nothing is released;
   *        anything else (processing, requires_action, unreachable) -> UNCERTAIN.
   *                     Nothing changes locally. Holds are retained.
   *
   * It never releases inventory or points. `release` does, after
   * `assertCannotSucceed`.
   */
  async cancelOpenAttempt({ orderId, memberRef, staffRef, requestId }) {
    if (!this.provider) {
      throw new PaymentError("Payments are not configured on this instance", "payments_unavailable", 503);
    }
    const { rows } = await this.pool.query(`
      select p.id, p.provider_intent_id, p.status, o.payable_pence, o.member_ref
        from ticketing.payment_intents p join ticketing.orders o on o.id = p.order_id
       where p.order_id = $1 and o.member_ref = $2
       order by p.created_at`, [orderId, memberRef]);
    if (rows.length === 0) {
      const exists = await this.pool.query(
        "select 1 from ticketing.orders where id = $1 and member_ref = $2", [orderId, memberRef]);
      if (exists.rowCount === 0) throw new PaymentError("Order not found", "order_not_found", 404);
    }

    const outcomes = [];
    for (const row of rows) {
      if (row.status === "SUCCEEDED" || row.status === "CANCELLED") {
        outcomes.push({ paymentIntentId: row.provider_intent_id, outcome: row.status === "SUCCEEDED" ? "already_succeeded" : "already_cancelled" });
        continue;
      }
      let cancelError = null;
      try {
        await this.provider.cancelPaymentIntent(row.provider_intent_id);
      } catch (error) {
        cancelError = error?.code ?? "cancel_refused";
      }
      let remote;
      try {
        remote = await this.provider.getPaymentIntent(row.provider_intent_id);
      } catch (error) {
        outcomes.push({ paymentIntentId: row.provider_intent_id, outcome: "uncertain",
          reason: `provider could not be read (${error?.code ?? "error"})`, cancelError });
        continue;
      }

      if (remote.status === "canceled") {
        await this.#tx(async (client) => {
          await client.query(`
            update ticketing.payment_intents
               set status = 'CANCELLED', last_event_at = greatest(coalesce(last_event_at, now()), now()), updated_at = now()
             where id = $1 and status not in ('SUCCEEDED','CANCELLED')
          `, [row.id]);
          await client.query(`
            insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
            values ('RELEASE_POINTS_HOLD', $1, $2, $3) on conflict (dedupe_key) do nothing
          `, [orderId, `clear-attempt:${row.provider_intent_id}`,
            JSON.stringify({ memberRef, paymentIntentId: row.provider_intent_id })]);
          await this.#audit(client, { action: "payment.attempt_cancelled", resourceRef: orderId, requestId,
            payload: { providerStatus: remote.status, staffRef: staffRef ?? null, cancelError } });
        });
        outcomes.push({ paymentIntentId: row.provider_intent_id, outcome: "cancelled" });
      } else if (remote.status === "succeeded") {
        const received = remote.amountReceivedPence;
        await this.#tx(async (client) => {
          if (received !== row.payable_pence) {
            await this.#audit(client, { action: "payment.cancel_lost_race_amount_mismatch", resourceRef: orderId,
              requestId, payload: { received, payable: row.payable_pence } });
            return;
          }
          await client.query(`
            update ticketing.payment_intents set status = 'SUCCEEDED', amount_received_pence = $2,
                   last_event_at = greatest(coalesce(last_event_at, now()), now()), updated_at = now()
             where id = $1 and status <> 'SUCCEEDED'
          `, [row.id, received]);
          await client.query(`
            insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
            values ('SETTLE_ORDER', $1, $2, $3) on conflict (dedupe_key) do nothing
          `, [orderId, `settle:${row.provider_intent_id}`,
            JSON.stringify({ memberRef, paymentIntentId: row.provider_intent_id })]);
          await this.#audit(client, { action: "payment.cancel_lost_race", resourceRef: orderId, requestId,
            payload: { staffRef: staffRef ?? null } });
        });
        outcomes.push({ paymentIntentId: row.provider_intent_id,
          outcome: received === row.payable_pence ? "succeeded_instead" : "succeeded_amount_mismatch" });
      } else {
        outcomes.push({ paymentIntentId: row.provider_intent_id, outcome: "uncertain",
          providerStatus: remote.status, cancelError });
      }
    }

    // Clear the open attempt now rather than waiting for the worker, once
    // EVERY intent is provider-confirmed cancelled. Idempotent with the outbox
    // item enqueued above.
    const allCancelled = outcomes.length > 0 && outcomes.every((o) => o.outcome === "cancelled" || o.outcome === "already_cancelled");
    if (allCancelled) {
      await this.orders.clearPaymentAttempt(orderId, memberRef, { requestId }).catch((error) => {
        if (error.code !== "no_payment_attempt") throw error;
      });
    }
    return {
      orderId,
      outcomes,
      cannotSucceed: rows.length === 0 || allCancelled,
      note: "Nothing was released. Release separately; it re-checks the provider.",
    };
  }

  /**
   * STAFF: finish the checkout-safety sequence for an abandoned Stripe
   * checkout as one authenticated operation.
   *
   * This is deliberately not an order/refund cancellation feature. It applies
   * only to an unpaid checkout which already has a provider intent. The member
   * reference is read from the order rather than accepted from the caller.
   *
   * The order of operations is the safety boundary:
   *   1. cancel every non-terminal intent through Stripe;
   *   2. retrieve every intent again and require `canceled`;
   *   3. request the existing idempotent points-hold release;
   *   4. return inventory only after Rewards confirms the points release.
   *
   * A partial provider cancellation, an unreadable provider outcome, or an
   * unavailable Rewards service leaves the remaining holds in place. Replaying
   * this method resumes the same operation; it does not cancel or release a
   * second time.
   */
  async abandonCheckout({ orderId, staffRef, requestId }) {
    const { rows } = await this.pool.query(
      "select member_ref from ticketing.orders where id = $1", [orderId]);
    const memberRef = rows[0]?.member_ref;
    if (!memberRef) throw new PaymentError("Order not found", "order_not_found", 404);

    const cancellation = await this.cancelOpenAttempt({ orderId, memberRef, staffRef, requestId });
    if (cancellation.outcomes.length === 0) {
      throw new PaymentError(
        "This order has no Stripe checkout to abandon. Nothing was released.",
        "payment_attempt_not_found", 409);
    }

    // Do not trust the result assembled above as the release precondition.
    // Re-read Stripe now, immediately before recording the release request.
    await this.assertCannotSucceed(orderId);
    const order = await this.orders.release(orderId, memberRef, "PAYMENT_ABANDONED", { requestId });

    return {
      orderId,
      status: order.status,
      releasePending: order.status !== "RELEASED",
      cancellation: cancellation.outcomes,
      message: order.status === "RELEASED"
        ? "Stripe confirmed the checkout cancelled. Points and ticket inventory were released."
        : "Stripe confirmed the checkout cancelled. The points release is still pending, so ticket inventory remains held.",
    };
  }

  /**
   * Refuse unless no payment for this order can still succeed, AS THE PROVIDER
   * REPORTS IT NOW. Local rows are not enough: a decline leaves an intent
   * payable, and a webhook may be late.
   */
  async assertCannotSucceed(orderId) {
    const hosted = await this.pool.query(
      "select provider_session_id from ticketing.checkout_sessions where order_id = $1 and status = 'OPEN'",
      [orderId]);
    if (hosted.rowCount > 0) {
      throw new PaymentError(
        "A Stripe checkout for this order is still open and can accept payment. "
        + "Wait for Stripe to confirm that it expired. Nothing was released.",
        "payment_outcome_uncertain", 409);
    }
    const { rows } = await this.pool.query(
      "select provider_intent_id, status from ticketing.payment_intents where order_id = $1", [orderId]);
    for (const row of rows) {
      if (row.status === "SUCCEEDED") {
        throw new PaymentError("This order has a successful payment. Refund it; do not release it.", "already_paid", 409);
      }
      if (!this.provider) {
        throw new PaymentError("The payment provider is not configured, so it cannot be confirmed that no payment can "
          + "still succeed. Nothing was released.", "payment_outcome_uncertain", 409);
      }
      let remote;
      try {
        remote = await this.provider.getPaymentIntent(row.provider_intent_id);
      } catch (error) {
        throw new PaymentError(`The provider could not be asked about ${row.provider_intent_id} `
          + `(${error?.code ?? "error"}). Nothing was released.`, "payment_outcome_uncertain", 409);
      }
      if (remote.status !== "canceled") {
        throw new PaymentError(`Payment ${row.provider_intent_id} is '${remote.status}' with the provider and could `
          + "still succeed. Cancel the payment attempt first. Nothing was released.", "payment_outcome_uncertain", 409);
      }
    }
    return { intentsChecked: rows.length };
  }

  /**
   * Payments needing a person.
   *
   * THIS IS A QUEUE, NOT A NOTIFICATION. Nothing here tells anybody anything:
   * no email is sent, no alert is raised, no pager fires. An item sits in this
   * list until a human opens the list. Describing it as "escalated to a person"
   * — which an earlier version of this code and its documentation did — claims
   * an alerting path that does not exist, and the gap between those two is
   * where money sits unnoticed.
   *
   * Building that notification is a separate piece of work. Until it exists,
   * somebody has to check this on a schedule, and the fact that this is a
   * manual routine is stated in the response itself so a reader of the API
   * cannot form the wrong impression either.
   *
   * A READ. It resolves nothing; `retryAbandoned` is the action.
   */
  /**
   * How many things are waiting for a person, by kind. Counts only: no order,
   * customer, email or provider id, so it can go to a log line an alert reads.
   * The same three conditions as attentionQueue(); a person opens that list.
   */
  async attentionCounts() {
    const { rows } = await this.pool.query(`
      select (select count(*)::int from ticketing.payment_events e where e.outcome = 'ESCALATED'
                 and not exists (select 1 from ticketing.attention_acknowledgements k where k.kind = 'PAYMENT_EVENT' and k.ref = e.provider_event_id)) as escalations,
             (select count(*)::int from ticketing.outbox where status = 'ABANDONED') as abandoned,
             (select count(*)::int from ticketing.ticket_deliveries d where d.status = 'UNKNOWN'
                 and not exists (select 1 from ticketing.attention_acknowledgements k where k.kind = 'TICKET_DELIVERY' and k.ref = d.order_id::text)) as unresolved_deliveries`);
    const r = rows[0];
    return { escalations: r.escalations, abandoned: r.abandoned, unresolvedDeliveries: r.unresolved_deliveries,
      total: r.escalations + r.abandoned + r.unresolved_deliveries };
  }

  async attentionQueue({ limit = 50 } = {}) {
    const escalations = await this.pool.query(`
      select provider_event_id, event_type, provider_intent_id, detail, received_at
        from ticketing.payment_events e where outcome = 'ESCALATED'
         and not exists (select 1 from ticketing.attention_acknowledgements k where k.kind = 'PAYMENT_EVENT' and k.ref = e.provider_event_id)
       order by received_at desc limit $1`, [limit]);
    const abandoned = await this.pool.query(`
      select id, kind, order_id, attempts, last_error, created_at
        from ticketing.outbox where status = 'ABANDONED'
       order by created_at desc limit $1`, [limit]);
    // Ticket emails whose outcome nobody can state: the provider may have
    // accepted the message and the answer was lost, and the provider's
    // idempotency window has since passed. Resending would be a guess, so these
    // wait for a person — the same rule the payment rows above follow.
    const unresolvedDeliveries = await this.pool.query(`
      select d.order_id, d.attempts, d.last_error, d.adapter, d.first_attempt_at, d.updated_at
        from ticketing.ticket_deliveries d
       where d.status = 'UNKNOWN'
         and not exists (select 1 from ticketing.attention_acknowledgements k where k.kind = 'TICKET_DELIVERY' and k.ref = d.order_id::text)
       order by d.updated_at desc limit $1`, [limit]);
    return {
      escalations: escalations.rows,
      abandoned: abandoned.rows,
      unresolvedDeliveries: unresolvedDeliveries.rows,
      note: "Nothing here is resolved automatically. Money moved, or may have moved, "
        + "and the order did not finish — which is exactly when an automatic action "
        + "would be the wrong one. The same applies to an unresolved ticket email: "
        + "the customer may already have it.",
      // Said plainly, because the difference between a queue and an alert is the
      // difference between a problem somebody knows about and one nobody does.
      notification: "The worker writes an ERROR log line \"events attention required\" (counts only) "
        + "on every pass while this list is non-empty. A person is notified ONLY if a log-based "
        + "alert on that line is configured for the deployment; the service sends nothing itself.",
      recovery: "POST /v1/staff/orders/outbox/{id}/retry re-queues an abandoned item. "
        + "POST /v1/orders/{id}/payment/reconcile asks the provider what actually "
        + "happened. Neither releases inventory. An UNKNOWN ticket email is settled by "
        + "looking the message up at the provider by its recorded id or the customer's "
        + "address; there is deliberately no button that resends one, because a "
        + "duplicate is the one outcome a blind retry guarantees.",
    };
  }

  /**
   * A person acknowledges one attention item (018): they looked at it and say
   * what they did. It resolves and changes nothing else, and is the only way an
   * escalated payment event or an UNKNOWN ticket email leaves the queue.
   * Abandoned work is not acknowledgeable: retry it (`retryAbandoned`).
   * Idempotent: the first acknowledgement stands.
   */
  async acknowledgeAttention({ kind, ref, note, actor, requestId }) {
    const text = typeof note === "string" ? note.trim() : "";
    if (text.length < 3 || text.length > 500) {
      throw new PaymentError("A note of 3 to 500 characters is required, saying what was done "
        + "(for example: refunded manually in Stripe; ticket marked not valid for entry).", "note_required", 422);
    }
    const lookup = {
      PAYMENT_EVENT: "select 1 from ticketing.payment_events where provider_event_id = $1 and outcome = 'ESCALATED'",
      TICKET_DELIVERY: "select 1 from ticketing.ticket_deliveries where order_id::text = $1 and status = 'UNKNOWN'",
    }[kind];
    if (!lookup) {
      throw new PaymentError("kind must be PAYMENT_EVENT or TICKET_DELIVERY. Abandoned work is retried, not acknowledged.",
        "invalid_request", 422);
    }
    if (typeof ref !== "string" || ref.length < 1 || ref.length > 255) {
      throw new PaymentError("ref is required", "invalid_request", 422);
    }
    return this.#tx(async (client) => {
      if ((await client.query(lookup, [ref])).rowCount === 0) {
        throw new PaymentError("No such item is waiting for attention", "attention_item_not_found", 404);
      }
      const inserted = await client.query(`
        insert into ticketing.attention_acknowledgements (kind, ref, acknowledged_by, note)
        values ($1, $2, $3, $4) on conflict (kind, ref) do nothing
        returning acknowledged_at, acknowledged_by, note`, [kind, ref, actor.ref, text]);
      const record = inserted.rows[0] ?? (await client.query(
        "select acknowledged_at, acknowledged_by, note from ticketing.attention_acknowledgements where kind = $1 and ref = $2",
        [kind, ref])).rows[0];
      if (inserted.rowCount > 0) {
        await this.#audit(client, { action: "payments.attention_acknowledged", resourceRef: null, requestId,
          payload: { kind, ref, staffRef: actor.ref } });
      }
      return { kind, ref, alreadyAcknowledged: inserted.rowCount === 0,
        acknowledgedAt: record.acknowledged_at.toISOString(), acknowledgedBy: record.acknowledged_by, note: record.note };
    });
  }

  /**
   * Put an abandoned item back in the queue.
   *
   * The staff-visible recovery path, and the reason the attention queue is more
   * than a list of regrets. It resets the attempt count so the backoff starts
   * again — a person retrying has usually just fixed the thing that was broken.
   *
   * It does NOT release inventory, and there is deliberately no endpoint that
   * does: an abandoned SETTLE_ORDER means money moved, and the correct response
   * to that is never to give the seat away.
   */
  async retryAbandoned({ outboxId, staffRef, requestId }) {
    return this.#tx(async (client) => {
      const { rows } = await client.query(
        "select id, kind, order_id, status, attempts from ticketing.outbox where id = $1 for update",
        [outboxId]);
      const item = rows[0];
      if (!item) throw new PaymentError("No such outbox item", "outbox_item_not_found", 404);
      if (item.status !== "ABANDONED") {
        throw new PaymentError(`That item is ${item.status}, not abandoned`, "outbox_not_abandoned", 409);
      }
      await client.query(`
        update ticketing.outbox
           set status = 'PENDING', attempts = 0, next_attempt_at = now(), last_error = null
         where id = $1
      `, [outboxId]);
      await this.#audit(client, {
        action: "payments.outbox_retried", resourceRef: item.order_id, requestId,
        payload: { outboxId, kind: item.kind, previousAttempts: item.attempts, staffRef },
      });
      return { id: outboxId, kind: item.kind, orderId: item.order_id, status: "PENDING" };
    });
  }

  async #audit(client, { action, resourceRef, requestId, payload }) {
    await client.query(`
      insert into ticketing.audit_events
        (actor_kind, actor_ref, action, resource_kind, resource_ref, outcome, request_id, safe_payload)
      values ('SYSTEM', 'payments', $1, 'order', $2, 'AUTHORISED', $3, $4)
    `, [action, resourceRef ?? null, requestId ?? null, JSON.stringify(payload ?? {})]);
  }
}

export { PaymentError };
