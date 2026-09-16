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
import { RewardsRefusedError } from "./rewards-adapter.js";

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
  "payable_pence", "currency", "points_hold_ref", "points_hold_status", "payment_attempt_ref",
  "reservation_expires_at", "released_reason", "released_at", "paid_at", "fulfilment_status",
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
    // NOT_REQUIRED | PENDING | HELD | FAILED | REDEEMED. An order with PENDING
    // points is durable and holds its tickets, but cannot be paid until the
    // discount is confirmed. PAID with HELD means the redemption is still owed
    // (settlement retries it); REDEEMED means Rewards confirmed it.
    pointsHoldStatus: row.points_hold_status,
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
    // PENDING until tickets are committed; ISSUED only together with them (a
    // database trigger refuses it otherwise). Screens read this, never a URL.
    fulfilmentStatus: row.fulfilment_status,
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
    const orderId = randomUUID();

    // ── STEP 1: replay. A retry consumes neither inventory nor points. ──────
    const replayed = await this.#replay(this.pool, memberRef, idempotencyKey, print);
    if (replayed) return { order: replayed, replayed: true };

    // ── STEP 2: reads only. Nothing here can be left behind. ────────────────
    // The balance read is a network call, but it is a READ: if it or anything
    // after it fails, no state exists anywhere to reconcile.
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
    const needsPoints = priced.pointsApplied > 0;

    // ── STEP 3: DURABLY RESERVE INVENTORY, AND COMMIT. ──────────────────────
    //
    // One transaction, no network call inside it, and it is finished before
    // anything external is touched. After this commits, every subsequent
    // failure is recoverable FROM OUR OWN DATABASE — which is the property the
    // previous ordering did not have.
    //
    // The order is durable but NOT payable while its points are PENDING: the
    // `orders_payable_needs_points_held` CHECK refuses it. That is what makes
    // the window between this step and the next safe.
    const created = await this.#tx(async (client) => {
      const current = await this.#readOnSale(client, eventId, pricingVersion, now);

      const held = await client.query(`
        update ticketing.event_inventory
           set held = held + $2, updated_at = now()
         where event_id = $1 and held + committed + $2 <= allocation
        returning allocation, held, committed
      `, [eventId, quantity]);
      if (held.rowCount === 0) {
        throw new OrderError("There are not enough tickets left", "sold_out");
      }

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
           points_applied, discount_pence, payable_pence, points_hold_status, reservation_expires_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      `, [orderId, eventId, memberRef, quantity, current.pricing_version, event.regular_pence,
        event.minimum_pence, priced.pointsApplied, priced.discountPence, priced.payablePence,
        needsPoints ? "PENDING" : "NOT_REQUIRED", expiresAt.toISOString()]);

      for (const line of priced.lines) {
        await client.query(`
          insert into ticketing.order_lines
            (order_id, ordinal, regular_pence, minimum_pence, discount_pence, points_applied, payable_pence)
          values ($1,$2,$3,$4,$5,$6,$7)
        `, [orderId, line.ordinal, line.regularPence, line.minimumPence,
          line.discountPence, line.pointsApplied, line.payablePence]);
      }

      if (needsPoints) {
        // Enqueued IN THE SAME TRANSACTION as the order. If this process dies
        // one instruction later, the work to finish the hold is already durable
        // and a worker will pick it up.
        await client.query(`
          insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
          values ('COMPLETE_POINTS_HOLD', $1, $2, $3)
          on conflict (dedupe_key) do nothing
        `, [orderId, `hold:${orderId}`, JSON.stringify({
          memberRef, points: priced.pointsApplied, expiresAt: expiresAt.toISOString(),
        })]);
      }

      try {
        await client.query(`
          insert into ticketing.order_reservation_requests
            (member_ref, idempotency_key, request_fingerprint, order_id)
          values ($1,$2,$3,$4)
        `, [memberRef, idempotencyKey, print, orderId]);
      } catch (error) {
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
      return toOrderView(row, await this.#lines(client, orderId), now);
    });

    if (!needsPoints) return { order: created, replayed: false };

    // ── STEP 4: hold the points, OUTSIDE any transaction. ───────────────────
    // Every outcome from here is recoverable, because the order is already
    // durable and the work item is already queued.
    const completed = await this.completePointsHold({ orderId, memberRef, requestId, now });
    return { order: completed, replayed: false };
  }

  /**
   * Confirm the Rewards hold for an order whose inventory is already reserved.
   *
   * Called inline by `reserve`, and again by the outbox worker if that inline
   * attempt died. Idempotent in every direction:
   *
   *   * the Rewards hold is keyed on the order id, so a second call adopts the
   *     first one's hold rather than taking a second;
   *   * an order already HELD returns immediately;
   *   * a crash between taking the hold and recording it is repaired by asking
   *     Rewards what it holds for this order — which is what `inspect` is for.
   */
  async completePointsHold({ orderId, memberRef, requestId, now = new Date() }) {
    const row = await this.#load(this.pool, orderId, memberRef);
    if (row.points_hold_status === "HELD") {
      return toOrderView(row, await this.#lines(this.pool, orderId), now);
    }
    if (row.status === "RELEASED") {
      throw new OrderError("This order was released before its points were held",
        "order_released", 409);
    }

    let holdId;
    try {
      // First ask what already exists. A previous attempt may have taken the
      // hold and died before recording it; taking another would be wrong and
      // asking is cheap.
      const existing = await this.rewards.inspect({ memberRef, orderRef: orderId });
      holdId = existing?.known ? existing.holdId : undefined;
    } catch {
      // An inspect failure is not informative either way; fall through to
      // reserve, which is itself idempotent on the order.
      holdId = undefined;
    }

    if (!holdId) {
      try {
        const hold = await this.rewards.reserve({
          memberRef, orderRef: orderId, points: row.points_applied,
          expiresAt: row.reservation_expires_at.toISOString(),
        });
        holdId = hold.holdId;
      } catch (error) {
        if (error instanceof RewardsRefusedError) {
          // A refusal means this call did not create a hold. It does NOT mean
          // no hold exists — an earlier attempt may have created one and lost
          // its response, and `hold_released` / `already_redeemed` are refusals
          // that only a pre-existing hold can produce. So the resolution goes
          // through reconciliation, which asks Rewards what is actually held
          // before anything is returned to the pool.
          const resolution = await this.#resolveOrReconcile(
            orderId, memberRef, requestId, error.code);
          if (resolution.released) {
            throw new OrderError(
              `Your points could not be held, so the order was cancelled and the tickets released. ${error.message}`,
              "points_hold_failed", 409);
          }
          // Rewards could not tell us what it holds. The seat stays held, the
          // reconciliation item is durable, and nobody is told the order was
          // cancelled when we do not know that it was.
          throw new OrderError(
            "We could not confirm your points discount just now. Your tickets are held "
            + "and we are still trying — this order cannot be paid until the discount is confirmed.",
            "points_hold_pending", 503);
        }
        // Rewards is unreachable. The order stays PENDING and unpayable, and
        // the queued work item will try again. Nothing is released on a
        // temporary failure.
        throw new OrderError(
          "We could not confirm your points discount just now. Your tickets are held "
          + "and we are still trying — this order cannot be paid until the discount is confirmed.",
          "points_hold_pending", 503);
      }
    }

    // We are now holding somebody's points. Recording that must either succeed
    // or be treated as a failure — the one thing it must not do is quietly
    // affect no rows, which is what happens if the order moved out of PENDING
    // while this call was in flight.
    const recorded = await this.#tx(async (client) => {
      const { rowCount } = await client.query(`
        update ticketing.orders
           set points_hold_ref = $2, points_hold_status = 'HELD'
         where id = $1 and member_ref = $3 and points_hold_status = 'PENDING'
      `, [orderId, holdId, memberRef]);
      if (rowCount === 0) return false;
      await client.query(
        "update ticketing.outbox set status = 'DONE', completed_at = now() where dedupe_key = $1 and status = 'PENDING'",
        [`hold:${orderId}`]);
      await this.#audit(client, {
        action: "order.points_held", resourceRef: orderId, outcome: "AUTHORISED", requestId,
        payload: { pointsApplied: row.points_applied },
      });
      return true;
    });

    if (!recorded) {
      // The order is no longer PENDING. Either another attempt recorded the
      // same hold — harmless, the hold id is the same one — or the order was
      // resolved underneath us and this hold now belongs to nothing. Telling
      // the two apart needs a read, and putting the points back if it is the
      // second needs Rewards, so both go through reconciliation rather than
      // being guessed at here.
      const after = await this.#load(this.pool, orderId, memberRef);
      if (after.points_hold_status !== "HELD") {
        await this.#enqueueReconciliation(orderId, memberRef, "hold_recorded_too_late");
        throw new OrderError(
          "We could not confirm your points discount just now. Your tickets are held "
          + "and we are still trying — this order cannot be paid until the discount is confirmed.",
          "points_hold_pending", 503);
      }
      return toOrderView(after, await this.#lines(this.pool, orderId), now);
    }

    const after = await this.#load(this.pool, orderId, memberRef);
    return toOrderView(after, await this.#lines(this.pool, orderId), now);
  }

  /**
   * Establish what Rewards actually holds for an order that never became
   * payable, put those points back if it holds any, and only then return the
   * seat.
   *
   * THIS IS THE ONLY PATH THAT MAY RELEASE SUCH AN ORDER. The rule it exists to
   * enforce is short: an unknown external outcome is never resolved by acting.
   * If Rewards cannot be reached, or answers something this code was not
   * written to handle, it THROWS — the caller retries, the seat stays held, and
   * an item that exhausts its attempts ends up in the attention queue where a
   * person can see it. Nothing here ever releases on a guess.
   */
  async resolveUnheldOrder({ orderId, memberRef, requestId, reason }) {
    const row = await this.#load(this.pool, orderId, memberRef);
    if (row.status !== "RESERVED" || row.points_hold_status !== "PENDING") {
      // Already resolved, already held, or already paid. Nothing owed.
      return { released: false, action: "not_applicable", status: row.status };
    }

    // May throw RewardsUnavailableError, and that is the point: "we could not
    // ask" must not become "there is nothing to release".
    const existing = await this.rewards.inspect({ memberRef, orderRef: orderId });

    if (!existing?.known) {
      // KNOWN: Rewards holds nothing for this order. Releasing strands nothing.
      await this.#releaseUnpayable(orderId, memberRef, requestId, reason ?? "no_hold_exists");
      return { released: true, action: "released_no_hold" };
    }

    // Both adapters report upper case; normalising here rather than trusting a
    // seam's casing is what stops a mis-read status from looking like "nothing
    // is held", which is the most dangerous possible answer to this question.
    const holdStatus = String(existing.status ?? "").toUpperCase();

    if (holdStatus === "REDEEMED") {
      // The points were SPENT. An order that never became payable cannot have
      // had its points redeemed, so this is a contradiction between two
      // systems, and releasing the seat would destroy the evidence of it.
      throw new OrderError(
        "Rewards reports these points as already spent for an order that was never payable. "
        + "This needs a person: releasing it would hide the contradiction.",
        "points_hold_redeemed_unexpectedly", 409);
    }

    if (holdStatus === "HELD") {
      try {
        await this.rewards.release({
          memberRef, holdId: existing.holdId, reason: "ORDER_ABANDONED",
        });
      } catch (error) {
        // `hold_released` means somebody already put them back — the outcome we
        // wanted. Anything else is unresolved and must keep its seat.
        if (!(error instanceof RewardsRefusedError && error.code === "hold_released")) throw error;
      }
    }
    else if (holdStatus !== "RELEASED") {
      // A status this code was not written to handle. Guessing at it is exactly
      // what this method exists not to do.
      throw new OrderError(
        `Rewards reported an unrecognised hold status (${holdStatus || "empty"}) for this order.`,
        "points_hold_status_unrecognised", 409);
    }

    // Either it was already released, or we have just been told it is. Only now
    // does the seat go back.
    await this.#releaseUnpayable(orderId, memberRef, requestId, reason ?? "hold_released");
    return { released: true, action: "released_after_hold_release" };
  }

  /** Try to resolve now; if the external outcome cannot be established, leave a
   *  durable item that will keep trying. Never returns "released" on a guess. */
  async #resolveOrReconcile(orderId, memberRef, requestId, reason) {
    try {
      return await this.resolveUnheldOrder({ orderId, memberRef, requestId, reason });
    } catch {
      await this.#enqueueReconciliation(orderId, memberRef, reason);
      return { released: false, action: "reconciliation_queued" };
    }
  }

  /**
   * Hand the order over to reconciliation, durably.
   *
   * The COMPLETE item is closed in the SAME transaction, because retrying
   * `reserve` after a terminal refusal would refuse identically forever — the
   * open question is no longer "can we hold the points" but "what is Rewards
   * holding", and that is a different item with its own fresh attempts.
   */
  async #enqueueReconciliation(orderId, memberRef, reason) {
    await this.#tx(async (client) => {
      await client.query(
        "update ticketing.outbox set status = 'DONE', completed_at = now()"
        + " where dedupe_key = $1 and status = 'PENDING'", [`hold:${orderId}`]);
      await client.query(`
        insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
        values ('RECONCILE_POINTS_HOLD', $1, $2, $3)
        on conflict (dedupe_key) do nothing
      `, [orderId, `reconcile:${orderId}`, JSON.stringify({ memberRef, reason })]);
    });
  }

  /**
   * DELIBERATELY REMOVED: `releaseUnheldOrder()`.
   *
   * It released an order whose points were still PENDING without asking Rewards
   * what it held, which is exactly how a hold whose response was lost became
   * stranded points. The only caller was outbox abandonment, and it now calls
   * `resolveUnheldOrder()` instead. Do not reinstate a method that returns a
   * seat without a confirmed answer about the points.
   */

  async #releaseUnpayable(orderId, memberRef, requestId, reason) {
    await this.#tx(async (client) => {
      const row = await this.#load(client, orderId, memberRef, { lock: true });
      if (row.status !== "RESERVED" || row.points_hold_status !== "PENDING") return;
      await client.query(`
        update ticketing.event_inventory
           set held = held - $2, updated_at = now()
         where event_id = $1 and held >= $2
      `, [row.event_id, row.quantity]);
      // The frozen pricing is NOT rewritten. `points_applied` stays as the
      // record of what the customer accepted; only the hold status moves.
      await client.query(`
        update ticketing.orders
           set status = 'RELEASED', released_reason = 'POINTS_HOLD_FAILED', released_at = now(),
               points_hold_status = 'FAILED'
         where id = $1
      `, [orderId]);
      // BOTH items, because the order is now resolved: the completion item that
      // could not finish, and the reconciliation item that just did. Leaving
      // either PENDING would have a worker keep working a settled order.
      await client.query(
        "update ticketing.outbox set status = 'DONE', completed_at = now()"
        + " where dedupe_key = any($1::text[]) and status <> 'DONE'",
        [[`hold:${orderId}`, `reconcile:${orderId}`]]);
      await this.#audit(client, {
        action: "order.released", resourceRef: orderId, outcome: "AUTHORISED",
        reason: `POINTS_HOLD_FAILED:${reason}`, requestId,
      });
    });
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

  /**
   * Payment settled. Idempotent, and resumable after a crash at any point.
   *
   * THREE STEPS, AND ONLY THE MIDDLE ONE LEAVES THE DATABASE (migration 008):
   *
   *   1. (transaction) inventory held -> committed, order PAID. The payment was
   *      already verified before this is reached, so the seat is the customer's.
   *   2. (no transaction, no lock) Rewards `redeem`, idempotent on the hold.
   *   3. (transaction) points_hold_status HELD -> REDEEMED, only if still HELD.
   *
   * Earlier this called Rewards INSIDE step 1's transaction, holding the order
   * row lock and the event's inventory row lock for as long as Rewards took. A
   * slow Rewards call then blocked every concurrent buyer of the event.
   *
   * A failure in step 2 throws AFTER step 1 committed. The order is PAID with its
   * points still HELD, which is a representable, visible state ("redemption
   * owed"). The caller's outbox item is retried, step 1 is a no-op on replay, and
   * ticket issuance refuses until step 3 has happened.
   */
  async markPaid(orderId, memberRef, settlementRef, { requestId } = {}) {
    // ── 1. Commit the seat ────────────────────────────────────────────────────
    const paid = await this.#tx(async (client) => {
      const row = await this.#load(client, orderId, memberRef, { lock: true });
      if (row.status === "PAID") return row;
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
      await this.#audit(client, {
        action: "order.paid", resourceRef: orderId, outcome: "AUTHORISED", requestId,
        payload: { payablePence: row.payable_pence, pointsApplied: row.points_applied } });
      return this.#load(client, orderId, memberRef);
    });

    // ── 2. Redeem the points, outside any transaction ────────────────────────
    if (paid.points_hold_ref && paid.points_hold_status === "HELD") {
      await this.rewards.redeem({ memberRef, holdId: paid.points_hold_ref, settlementRef });

      // ── 3. Record that it happened ──────────────────────────────────────────
      await this.#tx(async (client) => {
        const recorded = await client.query(`
          update ticketing.orders set points_hold_status = 'REDEEMED'
           where id = $1 and member_ref = $2 and points_hold_status = 'HELD'
          returning id
        `, [orderId, memberRef]);
        if (recorded.rowCount > 0) {
          await this.#audit(client, {
            action: "order.points_redeemed", resourceRef: orderId, outcome: "AUTHORISED", requestId,
            payload: { pointsApplied: paid.points_applied } });
        }
      });
    }

    const client = await this.pool.connect();
    try {
      return toOrderView(await this.#load(client, orderId, memberRef), await this.#lines(client, orderId));
    } finally {
      client.release();
    }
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
