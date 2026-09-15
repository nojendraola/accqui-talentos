// Orders and durable inventory reservations.
//
// THE ONE RULE THIS FILE EXISTS FOR: a reservation is never released because
// time passed. Nothing here reads the clock to decide whether inventory goes
// back on sale. `reservation_expires_at` is written, reported and used to sort
// a staff queue — and never, anywhere, to release anything. There is no
// sweeper, no cron target and no `expireOrders()`, deliberately.
//
// Overselling is prevented by ONE conditional UPDATE, not by a read followed by
// a write:
//
//   update event_inventory set held = held + $q
//    where event_id = $e and held + committed + $q <= allocation
//
// Zero rows means sold out. There is no window between the check and the write
// because they are the same statement, and the `inventory_within_allocation`
// CHECK is the backstop if a future path forgets.
//
// That statement also takes the row lock every concurrent buyer of this event
// must pass through, which is why the purchase-limit count below it is correct
// rather than racy: two requests from the same account cannot both read the old
// count, because the second one is waiting on the first.

import { createHash, randomUUID } from "node:crypto";
import { PricingRefusedError, assessChargeability, paymentMinimumPence, priceOrder } from "./order-pricing.js";

export class OrderError extends Error {
  constructor(message, code, httpStatus = 409) {
    super(message);
    this.name = "OrderError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const ORDER_FIELDS = [
  "id", "event_id", "member_ref", "status", "quantity", "event_pricing_version",
  "regular_pence", "minimum_pence", "points_applied", "discount_pence",
  "payable_pence", "currency", "points_hold_ref", "payment_attempt_ref",
  "reservation_expires_at", "released_reason", "released_at", "paid_at",
  "refunded_at", "version", "created_at", "updated_at",
];
const ORDER_COLUMNS = ORDER_FIELDS.join(", ");

/** How long a reservation is expected to take. NOT a deadline after which
 *  anything is released — see the header. It is how long the customer is told
 *  they have, and how a staff queue is ordered. */
const RESERVATION_WINDOW_MS = 15 * 60 * 1000;

/** The request fingerprint an idempotency key is bound to. A replayed key with
 *  a different request is refused rather than quietly answering a question
 *  nobody asked. */
function fingerprint(request) {
  return createHash("sha256").update(JSON.stringify([
    request.eventId, request.quantity, request.requestedPoints, request.pricingVersion,
  ])).digest("hex");
}

function toOrderView(row, lines, now = new Date()) {
  return {
    id: row.id,
    eventId: row.event_id,
    status: row.status,
    quantity: row.quantity,
    eventPricingVersion: row.event_pricing_version,
    regularPence: row.regular_pence,
    minimumPence: row.minimum_pence,
    pointsApplied: row.points_applied,
    discountPence: row.discount_pence,
    payablePence: row.payable_pence,
    currency: row.currency,
    pointsHoldRef: row.points_hold_ref,
    paymentAttemptRef: row.payment_attempt_ref,
    reservationExpiresAt: row.reservation_expires_at.toISOString(),
    // DERIVED on every read, never stored. A stored flag needs a writer, a
    // writer is a sweeper, and a sweeper that can write "overdue" is one line
    // away from writing "released".
    overdue: (row.status === "RESERVED" || row.status === "PENDING_PAYMENT")
      && row.reservation_expires_at.getTime() <= now.getTime(),
    releasedReason: row.released_reason,
    releasedAt: row.released_at ? row.released_at.toISOString() : null,
    paidAt: row.paid_at ? row.paid_at.toISOString() : null,
    refundedAt: row.refunded_at ? row.refunded_at.toISOString() : null,
    version: row.version,
    createdAt: row.created_at.toISOString(),
    lines: lines.map((l) => ({
      ordinal: l.ordinal,
      regularPence: l.regular_pence,
      minimumPence: l.minimum_pence,
      discountPence: l.discount_pence,
      pointsApplied: l.points_applied,
      payablePence: l.payable_pence,
    })),
  };
}

export class OrdersRepository {
  constructor(pool, rewards, env = process.env) {
    this.pool = pool;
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

  async #audit(client, { action, resourceRef, outcome, reason, requestId, payload }) {
    await client.query(`
      insert into ticketing.audit_events
        (actor_kind, actor_ref, action, resource_kind, resource_ref, outcome, reason, request_id, safe_payload)
      values ('SYSTEM', $1, $2, 'order', $3, $4, $5, $6, $7)
    `, ["orders", action, resourceRef ?? null, outcome, reason ?? null, requestId ?? null,
      JSON.stringify(payload ?? {})]);
  }

  async #lines(client, orderId) {
    const { rows } = await client.query(
      "select ordinal, regular_pence, minimum_pence, discount_pence, points_applied, payable_pence"
      + " from ticketing.order_lines where order_id = $1 order by ordinal", [orderId]);
    return rows;
  }

  async #load(client, orderId, memberRef, { lock = false } = {}) {
    const { rows } = await client.query(
      `select ${ORDER_COLUMNS} from ticketing.orders where id = $1 and member_ref = $2${lock ? " for update" : ""}`,
      [orderId, memberRef]);
    const row = rows[0];
    if (!row) throw new OrderError("Order not found", "order_not_found", 404);
    return row;
  }

  /** A replay returns the SAME order. A different request under the same key is
   *  a conflict, which the stored fingerprint makes detectable. */
  async #replay(client, memberRef, idempotencyKey, print) {
    const { rows } = await client.query(
      "select order_id, request_fingerprint from ticketing.order_reservation_requests"
      + " where member_ref = $1 and idempotency_key = $2", [memberRef, idempotencyKey]);
    const seen = rows[0];
    if (!seen) return null;
    if (seen.request_fingerprint !== print) {
      throw new OrderError(
        "This idempotency key was already used for a different request", "idempotency_key_reused");
    }
    const row = await this.#load(client, seen.order_id, memberRef);
    return toOrderView(row, await this.#lines(client, seen.order_id));
  }

  /**
   * Reserve tickets.
   *
   * Ordering matters and is deliberate:
   *   1. replay check      — a retry must not consume inventory at all;
   *   2. event read        — published, on sale, and the quoted price still current;
   *   3. INVENTORY UPDATE  — the conditional update; also the serialisation point;
   *   4. purchase limit    — correct only because (3) already holds the lock;
   *   5. price, server-side, from the event's own numbers;
   *   6. chargeability     — floor, zero-cash and payment-minimum, separately;
   *   7. points hold       — external, and the one step that can leave a trace
   *                          behind if the commit then fails;
   *   8. insert and commit.
   */
  async reserve({ memberRef, eventId, quantity, requestedPoints = 0, pricingVersion,
    idempotencyKey, requestId, now = new Date() }) {
    if (typeof idempotencyKey !== "string" || idempotencyKey.length < 16 || idempotencyKey.length > 128) {
      throw new OrderError("An Idempotency-Key of 16 to 128 characters is required", "invalid_request", 400);
    }
    const print = fingerprint({ eventId, quantity, requestedPoints, pricingVersion });

    // The order id is chosen BEFORE the points hold so the hold can be keyed on
    // it. That is what makes the hold idempotent on the order rather than on a
    // caller's retry key, and what lets `inspect(orderRef)` recover a lost
    // response without guessing an id.
    const orderId = randomUUID();

    // ── PHASE 1: replay, outside any transaction ────────────────────────────
    // A retry must consume neither inventory nor points, so it is answered
    // before anything external is touched.
    const replayed = await this.#replay(this.pool, memberRef, idempotencyKey, print);
    if (replayed) return { order: replayed, replayed: true };

    // ── PHASE 2: price, and take the points hold — STILL OUTSIDE the ────────
    //            transaction, and this is the important part.
    //
    // The points hold is a network call to the Rewards service. Taking it after
    // the inventory UPDATE would hold that row's lock across the round trip, and
    // that row is the one every concurrent buyer of this event queues on: one
    // slow Rewards response would stall the whole event's checkout for as long
    // as the timeout allows.
    //
    // The cost of this ordering is that a sold-out or limit-refused order may
    // briefly hold points. That is bounded and compensable — the catch below
    // releases them — whereas a stalled lock is neither.
    const event = await this.#readOnSale(this.pool, eventId, pricingVersion, now);

    const balance = await this.rewards.balance(memberRef);
    const priced = priceOrder({
      quantity,
      regularPence: event.regular_pence,
      minimumPence: event.minimum_pence,
      requestedPoints,
      spendablePoints: balance.spendable,
    });
    assessChargeability(priced, { paymentMinimumPence: paymentMinimumPence(this.env) });

    const expiresAt = new Date(now.getTime() + RESERVATION_WINDOW_MS);

    let holdRef = null;
    if (priced.pointsApplied > 0) {
      // Rewards re-checks affordability under its own member lock, so a balance
      // that shrank since the read above is refused there rather than silently
      // repriced here. A refusal is the honest outcome: the customer accepted a
      // discount that is no longer available and must see the new figure.
      const hold = await this.rewards.reserve({
        memberRef, orderRef: orderId, points: priced.pointsApplied,
        expiresAt: expiresAt.toISOString(),
      });
      holdRef = hold.holdId;
    }

    // ── PHASE 3: inventory and the order row, in one transaction ────────────
    try {
      return await this.#tx(async (client) => {
        // Re-checked inside the transaction: the event was read before the
        // points hold, and a price change in that window must not be frozen
        // onto the order as though the customer had accepted it.
        const current = await this.#readOnSale(client, eventId, pricingVersion, now);

        // The conditional update. One statement, no window, and the
        // serialisation point every concurrent buyer passes through.
        const held = await client.query(`
          update ticketing.event_inventory
             set held = held + $2, updated_at = now()
           where event_id = $1 and held + committed + $2 <= allocation
          returning allocation, held, committed
        `, [eventId, quantity]);
        if (held.rowCount === 0) {
          throw new OrderError("There are not enough tickets left", "sold_out");
        }

        // Correct because the statement above holds the row lock every
        // concurrent buyer of this event queues behind.
        const { rows: countRows } = await client.query(`
          select coalesce(sum(quantity), 0)::int as held_tickets
            from ticketing.orders
           where event_id = $1 and member_ref = $2
             and status in ('RESERVED','PENDING_PAYMENT','PAID')
        `, [eventId, memberRef]);
        const already = countRows[0].held_tickets;
        if (already + quantity > current.max_per_account) {
          throw new OrderError(
            `This event is limited to ${current.max_per_account} tickets per account`
            + (already > 0 ? ` and you already have ${already}.` : "."),
            "purchase_limit_reached");
        }

        await client.query(`
          insert into ticketing.orders
            (id, event_id, member_ref, quantity, event_pricing_version, regular_pence, minimum_pence,
             points_applied, discount_pence, payable_pence, points_hold_ref, reservation_expires_at)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        `, [orderId, eventId, memberRef, quantity, current.pricing_version, event.regular_pence,
          event.minimum_pence, priced.pointsApplied, priced.discountPence, priced.payablePence,
          holdRef, expiresAt.toISOString()]);

        for (const line of priced.lines) {
          await client.query(`
            insert into ticketing.order_lines
              (order_id, ordinal, regular_pence, minimum_pence, discount_pence, points_applied, payable_pence)
            values ($1,$2,$3,$4,$5,$6,$7)
          `, [orderId, line.ordinal, line.regularPence, line.minimumPence,
            line.discountPence, line.pointsApplied, line.payablePence]);
        }

        try {
          await client.query(`
            insert into ticketing.order_reservation_requests
              (member_ref, idempotency_key, request_fingerprint, order_id)
            values ($1,$2,$3,$4)
          `, [memberRef, idempotencyKey, print, orderId]);
        } catch (error) {
          // Two identical requests raced past the replay check. The loser rolls
          // back — releasing its own inventory with it — and compensates its
          // points hold in the catch below.
          if (error.code === "23505") {
            throw new OrderError("This reservation is already being created", "reservation_in_progress");
          }
          throw error;
        }

        await this.#audit(client, {
          action: "order.reserved", resourceRef: orderId, outcome: "AUTHORISED", requestId,
          payload: { quantity, pointsApplied: priced.pointsApplied, payablePence: priced.payablePence },
        });

        const row = await this.#load(client, orderId, memberRef);
        return { order: toOrderView(row, await this.#lines(client, orderId), now), replayed: false };
      });
    } catch (error) {
      // The order did not commit, so any points taken above are orphaned.
      // Compensate, and if the compensation itself fails say so loudly rather
      // than swallowing it: an orphaned hold is recoverable by inspecting the
      // order reference, and a silent one is not.
      if (holdRef) {
        await this.rewards.release({
          memberRef, holdId: holdRef, reason: "CUSTOMER_CANCELLED",
        }).catch((releaseError) => {
          console.error(JSON.stringify({
            severity: "ERROR", requestId,
            message: "points hold could not be compensated after a failed reservation",
            orderRef: orderId, holdRef, cause: releaseError.message,
          }));
        });
      }
      throw error;
    }
  }

  /** The event, if it is on sale and still at the price the customer accepted.
   *  Reads the published view, so a draft or cancelled event cannot be ordered
   *  however the id was obtained. */
  async #readOnSale(client, eventId, pricingVersion, now) {
    const { rows } = await client.query(
      "select id, regular_pence, minimum_pence, max_per_account, pricing_version,"
      + " sales_open_at, sales_close_at from ticketing.published_events where id = $1", [eventId]);
    const event = rows[0];
    if (!event) throw new OrderError("This event is not on sale", "event_not_on_sale", 404);
    if (event.sales_open_at && event.sales_open_at.getTime() > now.getTime()) {
      throw new OrderError("Tickets are not on sale yet", "sales_not_open");
    }
    if (event.sales_close_at && event.sales_close_at.getTime() <= now.getTime()) {
      throw new OrderError("Ticket sales have closed", "sales_closed");
    }
    // A stale quote is REFUSED, never silently repriced. The customer sees the
    // new numbers and confirms again; nothing is charged behind them.
    if (pricingVersion !== undefined && pricingVersion !== event.pricing_version) {
      throw new OrderError(
        "The price of this event changed while you were booking. Please review the new price.",
        "pricing_changed");
    }
    return event;
  }

  async get(orderId, memberRef, now = new Date()) {
    const client = await this.pool.connect();
    try {
      const row = await this.#load(client, orderId, memberRef);
      return toOrderView(row, await this.#lines(client, orderId), now);
    } finally {
      client.release();
    }
  }

  async listForMember(memberRef, now = new Date()) {
    const { rows } = await this.pool.query(
      `select ${ORDER_COLUMNS} from ticketing.orders where member_ref = $1 order by created_at desc limit 50`,
      [memberRef]);
    const out = [];
    for (const row of rows) out.push(toOrderView(row, await this.#lines(this.pool, row.id), now));
    return out;
  }

  /** A payment attempt is opened. From here the order cannot be released until
   *  the attempt is cleared with a definitive provider outcome — at any age. */
  async attachPaymentAttempt(orderId, memberRef, paymentAttemptRef, { requestId } = {}) {
    if (typeof paymentAttemptRef !== "string" || paymentAttemptRef.length < 1 || paymentAttemptRef.length > 200) {
      throw new OrderError("paymentAttemptRef must be text of 1 to 200 characters", "invalid_request", 400);
    }
    return this.#tx(async (client) => {
      const row = await this.#load(client, orderId, memberRef, { lock: true });
      if (row.status !== "RESERVED" && row.status !== "PENDING_PAYMENT") {
        throw new OrderError(`An order that is ${row.status} cannot start a payment`, "order_not_payable");
      }
      await client.query(
        "update ticketing.orders set status = 'PENDING_PAYMENT', payment_attempt_ref = $2 where id = $1",
        [orderId, paymentAttemptRef]);
      if (row.points_hold_ref) {
        await this.rewards.attachPaymentAttempt({
          memberRef, holdId: row.points_hold_ref, paymentAttemptRef });
      }
      await this.#audit(client, {
        action: "order.payment_attempt_opened", resourceRef: orderId, outcome: "AUTHORISED", requestId });
      const after = await this.#load(client, orderId, memberRef);
      return toOrderView(after, await this.#lines(client, orderId));
    });
  }

  /**
   * The provider returned a DEFINITIVE outcome and the attempt is closed.
   *
   * This is the only way back out of PENDING_PAYMENT without paying, and it
   * exists as a separate step precisely so that "we stopped hearing from the
   * provider" cannot be mistaken for "the payment failed". An unknown outcome
   * leaves the attempt open, the order held, and a human to resolve it.
   */
  async clearPaymentAttempt(orderId, memberRef, { requestId } = {}) {
    return this.#tx(async (client) => {
      const row = await this.#load(client, orderId, memberRef, { lock: true });
      if (row.status !== "PENDING_PAYMENT") {
        throw new OrderError("There is no open payment attempt on this order", "no_payment_attempt");
      }
      await client.query(
        "update ticketing.orders set status = 'RESERVED', payment_attempt_ref = null where id = $1", [orderId]);
      if (row.points_hold_ref) {
        await this.rewards.clearPaymentAttempt({ memberRef, holdId: row.points_hold_ref });
      }
      await this.#audit(client, {
        action: "order.payment_attempt_cleared", resourceRef: orderId, outcome: "AUTHORISED", requestId });
      const after = await this.#load(client, orderId, memberRef);
      return toOrderView(after, await this.#lines(client, orderId));
    });
  }

  /** Payment settled. Inventory moves from held to committed and the points
   *  hold becomes a real debit. Idempotent: a replayed settlement returns the
   *  same paid order rather than an error. */
  async markPaid(orderId, memberRef, settlementRef, { requestId } = {}) {
    return this.#tx(async (client) => {
      const row = await this.#load(client, orderId, memberRef, { lock: true });
      if (row.status === "PAID") return toOrderView(row, await this.#lines(client, orderId));
      if (row.status !== "RESERVED" && row.status !== "PENDING_PAYMENT") {
        throw new OrderError(`An order that is ${row.status} cannot be settled`, "order_not_payable");
      }
      const moved = await client.query(`
        update ticketing.event_inventory
           set held = held - $2, committed = committed + $2, updated_at = now()
         where event_id = $1 and held >= $2
        returning held, committed
      `, [row.event_id, row.quantity]);
      if (moved.rowCount === 0) {
        throw new OrderError("This order's tickets are no longer held", "reservation_lost");
      }
      await client.query(
        "update ticketing.orders set status = 'PAID', paid_at = now(), payment_attempt_ref = null where id = $1",
        [orderId]);
      if (row.points_hold_ref) {
        await this.rewards.redeem({ memberRef, holdId: row.points_hold_ref, settlementRef });
      }
      await this.#audit(client, {
        action: "order.paid", resourceRef: orderId, outcome: "AUTHORISED", requestId,
        payload: { payablePence: row.payable_pence, pointsApplied: row.points_applied } });
      const after = await this.#load(client, orderId, memberRef);
      return toOrderView(after, await this.#lines(client, orderId));
    });
  }

  /**
   * Return the inventory and the points.
   *
   * NOT REACHABLE BY A TIMER. A reason is mandatory and there is no member of
   * `order_release_reason` meaning "it got old", because elapsed time is not
   * evidence that a payment cannot still land. While a payment attempt is open
   * this refuses at ANY age — the database CHECK
   * `orders_release_needs_no_attempt` says the same thing independently.
   *
   * Idempotent: releasing an already-released order returns it unchanged.
   */
  async release(orderId, memberRef, reason, { requestId } = {}) {
    const REASONS = ["PAYMENT_FAILED", "PAYMENT_ABANDONED", "CUSTOMER_CANCELLED",
      "ORDER_EXPIRED_UNPAID", "EVENT_CANCELLED"];
    if (!REASONS.includes(reason)) {
      throw new OrderError(
        `A release reason is required and must be one of ${REASONS.join(", ")}. `
        + "Expiry alone is not a reason: an order may still be paid after its window closes.",
        "release_reason_required", 400);
    }
    return this.#tx(async (client) => {
      const row = await this.#load(client, orderId, memberRef, { lock: true });
      if (row.status === "RELEASED") return toOrderView(row, await this.#lines(client, orderId));
      if (row.status === "PAID" || row.status === "REFUNDED") {
        throw new OrderError(
          "This order was paid. Refund it rather than releasing it.", "already_paid");
      }
      if (row.payment_attempt_ref) {
        throw new OrderError(
          "A payment attempt is still open on this order, so its tickets cannot be returned to sale. "
          + "Close the attempt with the provider first.",
          "payment_in_flight");
      }
      if (reason === "ORDER_EXPIRED_UNPAID" && row.status === "PENDING_PAYMENT") {
        throw new OrderError(
          "This order reached payment, so it cannot be released as never-attempted.",
          "release_reason_not_applicable");
      }
      await client.query(`
        update ticketing.event_inventory
           set held = held - $2, updated_at = now()
         where event_id = $1 and held >= $2
      `, [row.event_id, row.quantity]);
      await client.query(
        "update ticketing.orders set status = 'RELEASED', released_reason = $2, released_at = now() where id = $1",
        [orderId, reason]);
      if (row.points_hold_ref) {
        await this.rewards.release({ memberRef, holdId: row.points_hold_ref, reason });
      }
      await this.#audit(client, {
        action: "order.released", resourceRef: orderId, outcome: "AUTHORISED", reason, requestId });
      const after = await this.#load(client, orderId, memberRef);
      return toOrderView(after, await this.#lines(client, orderId));
    });
  }

  /**
   * Orders past their window that are still holding inventory.
   *
   * A READ. It releases nothing, and there is no endpoint that takes this list
   * and acts on it. Each entry is a decision for a person: confirm with the
   * provider that no payment can land, then release with the reason that
   * actually applies.
   */
  async listOverdue({ limit = 100, now = new Date() } = {}) {
    const { rows } = await this.pool.query(`
      select ${ORDER_FIELDS.map((f) => `o.${f}`).join(", ")}, e.title
        from ticketing.orders o
        join ticketing.events e on e.id = o.event_id
       where o.status in ('RESERVED','PENDING_PAYMENT')
         and o.reservation_expires_at <= $1
       order by o.reservation_expires_at asc
       limit $2
    `, [now.toISOString(), Math.min(Math.max(limit, 1), 200)]);
    return rows.map((row) => ({
      id: row.id,
      eventTitle: row.title,
      status: row.status,
      quantity: row.quantity,
      reservationExpiresAt: row.reservation_expires_at.toISOString(),
      overdueBySeconds: Math.floor((now.getTime() - row.reservation_expires_at.getTime()) / 1000),
      // The whole reason this list is advisory rather than actionable by a job.
      paymentAttemptOpen: row.payment_attempt_ref !== null,
      inventoryStillHeld: true,
    }));
  }
}

export { PricingRefusedError };
