// Orders and durable inventory reservations.
//
// A reservation is released for expiry only when the database proves that no
// payment attempt was ever opened and no provider intent can still succeed.
// Elapsed time alone is never enough. Guest checkout reclaims only that narrow
// ORDER_EXPIRED_UNPAID set while the event inventory row is locked; anything
// that reached payment remains a staff/provider decision at any age.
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
// must pass through, so concurrent reservations serialise on it.
//
// THERE IS NO PER-ACCOUNT PURCHASE LIMIT (product decision, 16 September 2026;
// migration 009 removed the column). A customer may buy up to the remaining
// allocation, and the conditional UPDATE above is the whole of that rule.

import { createHash, randomUUID } from "node:crypto";
import { PricingRefusedError, assessChargeability, paymentMinimumPence, priceOrder } from "./order-pricing.js";
import { RewardsRefusedError, RewardsUnavailableError } from "./rewards-adapter.js";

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
  "points_sync_generation", "points_synced_generation", "release_requested_reason", "release_requested_at",
];

const RELEASE_REASONS = ["PAYMENT_FAILED", "PAYMENT_ABANDONED", "CUSTOMER_CANCELLED",
  "ORDER_EXPIRED_UNPAID", "EVENT_CANCELLED"];

/** How long after a release to look once more for a points hold that landed
 *  late (a `reserve` still in flight when the release checked Rewards). */
const RELEASE_VERIFY_DELAY_SECONDS = 120;

const ORDER_COLUMNS = ORDER_FIELDS.join(", ");

/** How long a reservation is expected to take. NOT a deadline after which
 *  anything is released — see the header. It is how long the customer is told
 *  they have, and how a staff queue is ordered. */
const RESERVATION_WINDOW_MS = 15 * 60 * 1000;
const GUEST_ACTIVE_TICKET_LIMIT = 10;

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
    // NOT_REQUIRED | PENDING | HELD | FAILED | REDEEMED | RELEASED. An order with PENDING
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
    // Whether the Rewards hold has been confirmed to match this order's current
    // state (attempt attached / cleared / released). `pending` means the local
    // state is final and durable, and a queued sync is still bringing Rewards
    // in line.
    pointsSync: {
      generation: row.points_sync_generation,
      syncedGeneration: row.points_synced_generation,
      pending: row.points_synced_generation < row.points_sync_generation,
    },
    releaseRequested: row.release_requested_at
      ? { reason: row.release_requested_reason, at: row.release_requested_at.toISOString() }
      : null,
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
  /**
   * `options.faults` is a TEST seam: a function called with a named point
   * (e.g. "attach:before-commit") that may throw to simulate a crash there. It
   * is ignored unless NODE_ENV is exactly "test".
   */
  constructor(pool, rewards, env = process.env, options = {}) {
    this.pool = pool;
    this.rewards = rewards;
    this.env = env;
    this.faults = env?.NODE_ENV === "test" && typeof options.faults === "function" ? options.faults : null;
  }

  async #fault(point) {
    if (this.faults) await this.faults(point);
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
   *   3. INVENTORY UPDATE  — the conditional update; also the serialisation point,
   *                          and the only bound on quantity (no per-account cap);
   *   4. price, server-side, from the event's own numbers;
   *   5. chargeability     — floor, zero-cash and payment-minimum, separately;
   *   6. points hold       — external, and the one step that can leave a trace
   *                          behind if the commit then fails;
   *   7. insert and commit.
   */
  async reserve({ memberRef, memberToken, eventId, quantity, requestedPoints = 0, pricingVersion,
    idempotencyKey, requestId, deliveryContact = null, deliveryEmail = null,
    anonymous = false, now = new Date() }) {
    const contact = deliveryContact ?? (deliveryEmail
      ? { email: deliveryEmail, source: "website-account-verified" }
      : null);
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
    // The customer's own session reads their own balance. A service identity
    // cannot ask on their behalf, and does not need to: this read only happens
    // inside the request they made.
    // A zero-points purchase needs no Rewards read. This is both faster for
    // members and the boundary that lets a guest buy at full price without a
    // Rewards identity. Points remain account-only.
    const balance = requestedPoints === 0
      ? { spendable: 0 }
      : await this.rewards.balance(memberRef, { memberToken });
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

      // Serialize every reservation for this event before reclaiming or checking
      // the guest cap. This closes the race where two concurrent requests both
      // observe zero active tickets and then each reserve ten.
      const inventory = await client.query(
        "select allocation, held, committed from ticketing.event_inventory where event_id = $1 for update",
        [eventId]);
      if (inventory.rowCount === 0) throw new OrderError("This event has no ticket inventory", "sold_out");

      // Public guest checkout needs ordinary basket expiry. Reclaim only orders
      // that never reached payment and never used points. The order lock makes a
      // concurrent payment start wait; after this commit it sees RELEASED and is
      // refused. A live/succeeded provider intent is an absolute exclusion.
      const expired = await client.query(`
        select o.id, o.member_ref, o.quantity
          from ticketing.orders o
         where o.event_id = $1
           and o.member_ref like 'guest:%'
           and o.status = 'RESERVED'
           and o.points_applied = 0
           and o.payment_attempt_ref is null
           and o.reservation_expires_at <= $2
           and not exists (
             select 1 from ticketing.payment_intents p
              where p.order_id = o.id
                and p.status in ('REQUIRES_PAYMENT','PROCESSING','SUCCEEDED')
           )
         for update of o
      `, [eventId, now.toISOString()]);
      for (const stale of expired.rows) {
        await this.#returnInventory(client, { event_id: eventId, quantity: stale.quantity });
        await client.query(`
          update ticketing.orders
             set status = 'RELEASED', released_reason = 'ORDER_EXPIRED_UNPAID', released_at = now()
           where id = $1
        `, [stale.id]);
        await this.#audit(client, { action: "order.released", resourceRef: stale.id,
          outcome: "AUTHORISED", reason: "ORDER_EXPIRED_UNPAID", requestId,
          payload: { source: "guest-checkout-reclamation" } });
      }

      if (anonymous) {
        const active = await client.query(`
          select coalesce(sum(quantity), 0)::int as tickets
            from ticketing.orders
           where event_id = $1 and member_ref = $2
             and status in ('RESERVED','PENDING_PAYMENT')
        `, [eventId, memberRef]);
        if (active.rows[0].tickets + quantity > GUEST_ACTIVE_TICKET_LIMIT) {
          throw new OrderError(
            `Guest checkout is limited to ${GUEST_ACTIVE_TICKET_LIMIT} active tickets per event`,
            "guest_ticket_limit", 409);
        }
      }

      const held = await client.query(`
        update ticketing.event_inventory
           set held = held + $2, updated_at = now()
         where event_id = $1 and held + committed + $2 <= allocation
        returning allocation, held, committed
      `, [eventId, quantity]);
      if (held.rowCount === 0) {
        throw new OrderError("There are not enough tickets left", "sold_out");
      }

      await client.query(`
        insert into ticketing.orders
          (id, event_id, member_ref, quantity, event_pricing_version, regular_pence, minimum_pence,
           points_applied, discount_pence, payable_pence, points_hold_status, reservation_expires_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      `, [orderId, eventId, memberRef, quantity, current.pricing_version, event.regular_pence,
        event.minimum_pence, priced.pointsApplied, priced.discountPence, priced.payablePence,
        needsPoints ? "PENDING" : "NOT_REQUIRED", expiresAt.toISOString()]);

      // The delivery contact, in the SAME transaction as the order it belongs
      // to. Not a follow-up write: an order that exists without its recipient
      // is an order whose tickets can never be delivered, and a recipient
      // without an order is a stored address with no reason to exist. Either
      // gap would be created by a crash between two statements, so there is
      // only one statement's worth of gap to have.
      //
      // Absent is allowed and is not an error here. The booking still succeeds
      // and the tickets are still owned; delivery is what suffers, visibly, in
      // the attention queue. Refusing the booking instead would make an email
      // address a condition of buying a ticket.
      if (contact?.email) {
        await client.query(`
          insert into ticketing.order_delivery_contacts (order_id, email, source, full_name, mobile)
          values ($1,$2,$3,$4,$5)
          -- Bare ON CONFLICT, with no inference clause: naming the conflict
          -- target would require SELECT on this table, and the API role
          -- deliberately has INSERT only. It writes the recipient and can never
          -- read one back.
          on conflict do nothing
        `, [orderId, contact.email, contact.source,
          contact.fullName ?? null, contact.mobile ?? null]);
      }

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
    const completed = await this.completePointsHold({ orderId, memberRef, requestId, now, memberToken });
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
  async completePointsHold({ orderId, memberRef, requestId, now = new Date(), memberToken }) {
    const row = await this.#load(this.pool, orderId, memberRef);
    if (row.points_hold_status === "HELD") {
      return toOrderView(row, await this.#lines(this.pool, orderId), now);
    }
    if (row.status === "RELEASED" || row.release_requested_at) {
      // Taking a hold now would take points for an order that is being given
      // back. If an earlier attempt's hold landed anyway, the release's own
      // verification finds and releases it.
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
          // The customer's own session, present only when this runs inside the
          // request they made. A worker has none — and cannot take a hold
          // without one, which is the point: nobody spends a member's points
          // while they are not there.
          memberToken,
        });
        holdId = hold.holdId;
        await this.#fault("hold:after-reserve");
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
         where id = $1 and member_ref = $3 and points_hold_status = 'PENDING' and status <> 'RELEASED'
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
      if (after.status === "RELEASED") {
        // Released while this hold was being taken. The hold belongs to nothing:
        // hand it to the post-release verification, which releases it in Rewards.
        await this.#enqueueReleaseVerification(this.pool, orderId, memberRef, 0);
        throw new OrderError("This order was released before its points were held",
          "order_released", 409);
      }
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
          memberRef, holdId: existing.holdId, orderRef: orderId, reason: "ORDER_ABANDONED",
          sourceGeneration: await this.#bumpGeneration(orderId),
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
               points_hold_status = 'FAILED', release_requested_reason = null, release_requested_at = null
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
      "select id, regular_pence, minimum_pence, pricing_version, ends_at,"
      + " sales_open_at, sales_close_at from ticketing.published_events where id = $1", [eventId]);
    const event = rows[0];
    if (!event) throw new OrderError("This event is not on sale", "event_not_on_sale", 404);
    if (event.sales_open_at && event.sales_open_at.getTime() > now.getTime()) {
      throw new OrderError("Tickets are not on sale yet", "sales_not_open");
    }
    if (event.sales_close_at && event.sales_close_at.getTime() <= now.getTime()) {
      throw new OrderError("Ticket sales have closed", "sales_closed");
    }
    if (!event.ends_at || event.ends_at.getTime() <= now.getTime()) {
      throw new OrderError("This event has finished", "sales_closed");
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

  /**
   * The event behind an order as it is NOW, whatever its status. The customer's
   * order and payment pages need its name, place and time after sales close or
   * a cancellation, when it has left the published catalogue. Callers must
   * first have loaded the order for this member (`get`), which is the
   * ownership check; this reads nothing about anyone.
   */
  async eventSummary(eventId) {
    const { rows: [event] } = await this.pool.query(`
      select id, title, venue_name, venue_city, starts_at, ends_at, timezone, status
        from ticketing.events where id = $1`, [eventId]);
    return event ? {
      id: event.id, title: event.title, venueName: event.venue_name, venueCity: event.venue_city,
      startsAt: event.starts_at.toISOString(), endsAt: event.ends_at.toISOString(),
      timezone: event.timezone, status: event.status,
    } : null;
  }

  async listForMember(memberRef, now = new Date()) {
    const { rows } = await this.pool.query(
      `select ${ORDER_COLUMNS} from ticketing.orders where member_ref = $1 order by created_at desc limit 50`,
      [memberRef]);
    const out = [];
    for (const row of rows) out.push(toOrderView(row, await this.#lines(this.pool, row.id), now));
    return out;
  }

  // ── Payment attempts ───────────────────────────────────────────────────────
  //
  // NO REWARDS REQUEST INSIDE A TRANSACTION (migration 012; see
  // docs/architecture/events-points-hold-sync.md). Each operation is:
  //
  //   1. a short transaction that records the DESIRED state on the order, bumps
  //      `points_sync_generation` and enqueues a SYNC_POINTS_HOLD item in the
  //      same commit — so a crash one instruction later strands nothing;
  //   2. `syncPointsHold`, with no lock held, which inspects Rewards, applies
  //      only what is missing, and records the generation as synced by
  //      compare-and-set.
  //
  // The LOCAL state is what makes payment safe (release refuses while an
  // attempt or a live intent exists, in code and by trigger). Rewards' copy of
  // the attempt is a second guard, brought in line as soon as Rewards answers.

  /** Live or succeeded payment intents for an order, read inside the caller's
   *  transaction. A declined intent is REQUIRES_PAYMENT, i.e. still live. */
  async #intentCounts(client, orderId) {
    const { rows } = await client.query(`
      select count(*) filter (where status in ('REQUIRES_PAYMENT','PROCESSING'))::int as live,
             count(*) filter (where status = 'SUCCEEDED')::int as succeeded
        from ticketing.payment_intents where order_id = $1
    `, [orderId]);
    return rows[0];
  }

  async #intentStatus(client, orderId, providerIntentId) {
    const { rows } = await client.query(
      "select status from ticketing.payment_intents where order_id = $1 and provider_intent_id = $2",
      [orderId, providerIntentId]);
    return rows[0]?.status ?? null;
  }

  /** A hosted Checkout Session can accept money before Stripe creates its
   *  PaymentIntent. Treat that provider object as a live payment everywhere
   *  the older PaymentIntent-only flow protects release and attempt clearing. */
  async #openHostedCheckoutCount(client, orderId) {
    const { rows } = await client.query(`
      select count(*)::int as open
        from ticketing.checkout_sessions
       where order_id = $1 and status = 'OPEN'
    `, [orderId]);
    return rows[0].open;
  }

  async #enqueueSync(client, orderId, memberRef, generation, { delaySeconds = 0, suffix = "" } = {}) {
    await client.query(`
      insert into ticketing.outbox (kind, order_id, dedupe_key, payload, next_attempt_at)
      values ('SYNC_POINTS_HOLD', $1, $2, $3, now() + make_interval(secs => $4))
      on conflict (dedupe_key) do nothing
    `, [orderId, `points-sync:${orderId}:${generation}${suffix}`, JSON.stringify({ memberRef, generation }),
      delaySeconds]);
  }

  async #enqueueReleaseVerification(client, orderId, memberRef, delaySeconds = RELEASE_VERIFY_DELAY_SECONDS) {
    await client.query(`
      insert into ticketing.outbox (kind, order_id, dedupe_key, payload, next_attempt_at)
      values ('SYNC_POINTS_HOLD', $1, $2, $3, now() + make_interval(secs => $4))
      on conflict (dedupe_key) do nothing
    `, [orderId, `points-verify-released:${orderId}`, JSON.stringify({ memberRef, verifyReleased: true }),
      delaySeconds]);
  }

  /**
   * Open (or confirm) the payment attempt ON AN ALREADY LOCKED ORDER ROW, inside
   * the caller's transaction. Used by `attachPaymentAttempt` and by
   * `PaymentsRepository.createIntent`, which records the provider intent in the
   * same transaction so no crash can leave a live intent on an order whose
   * attempt is not open.
   *
   * Returns { replayed } — true when this exact attempt was already open.
   */
  async openPaymentAttemptLocked(client, row, paymentAttemptRef, { requestId } = {}) {
    if (typeof paymentAttemptRef !== "string" || paymentAttemptRef.length < 1 || paymentAttemptRef.length > 200) {
      throw new OrderError("paymentAttemptRef must be text of 1 to 200 characters", "invalid_request", 400);
    }
    if (row.release_requested_at) {
      throw new OrderError("This order is being released, so a payment cannot start", "release_in_progress");
    }
    if (row.status === "PENDING_PAYMENT") {
      if (row.payment_attempt_ref === paymentAttemptRef) return { replayed: true };
      // A different attempt is open. It may be replaced only if its intent is
      // recorded as definitively cancelled (a cancel webhook whose clear has not
      // run yet). Anything else could still take money.
      const previous = await this.#intentStatus(client, row.id, row.payment_attempt_ref);
      if (previous !== "CANCELLED") {
        throw new OrderError(
          "A different payment attempt is still open on this order", "payment_attempt_conflict");
      }
    } else if (row.status !== "RESERVED") {
      throw new OrderError(`An order that is ${row.status} cannot start a payment`, "order_not_payable");
    }
    const { rows } = await client.query(`
      update ticketing.orders
         set status = 'PENDING_PAYMENT', payment_attempt_ref = $2,
             points_sync_generation = points_sync_generation + 1
       where id = $1
      returning points_sync_generation
    `, [row.id, paymentAttemptRef]);
    if (row.points_hold_ref) {
      await this.#enqueueSync(client, row.id, row.member_ref, rows[0].points_sync_generation);
    }
    await this.#audit(client, {
      action: "order.payment_attempt_opened", resourceRef: row.id, outcome: "AUTHORISED", requestId,
      payload: { generation: rows[0].points_sync_generation, replaced: row.payment_attempt_ref ?? null },
    });
    return { replayed: false };
  }

  /** Lock the order in the caller's transaction and open the attempt on it. */
  async openPaymentAttempt(client, orderId, memberRef, paymentAttemptRef, { requestId } = {}) {
    const row = await this.#load(client, orderId, memberRef, { lock: true });
    return this.openPaymentAttemptLocked(client, row, paymentAttemptRef, { requestId });
  }

  /** A payment attempt is opened. From here the order cannot be released until
   *  the attempt is cleared with a definitive provider outcome — at any age. */
  async attachPaymentAttempt(orderId, memberRef, paymentAttemptRef, { requestId } = {}) {
    await this.#tx(async (client) => {
      const row = await this.#load(client, orderId, memberRef, { lock: true });
      await this.openPaymentAttemptLocked(client, row, paymentAttemptRef, { requestId });
      await this.#fault("attach:before-commit");
    });
    await this.#fault("attach:after-commit");
    return this.#syncInline(orderId, memberRef, requestId);
  }

  /**
   * The provider returned a DEFINITIVE outcome and the attempt is closed.
   *
   * This is the only way back out of PENDING_PAYMENT without paying, and it
   * exists as a separate step precisely so that "we stopped hearing from the
   * provider" cannot be mistaken for "the payment failed". It refuses while any
   * intent for the order is still live — a DECLINE leaves the intent payable.
   *
   * `paymentAttemptRef`, when given, names the attempt being closed: a clear for
   * an attempt that has since been replaced is a no-op, and repeating a clear
   * that already happened returns the order rather than an error.
   */
  async clearPaymentAttempt(orderId, memberRef, { requestId, paymentAttemptRef } = {}) {
    const outcome = await this.#tx(async (client) => {
      const row = await this.#load(client, orderId, memberRef, { lock: true });
      if (row.status !== "PENDING_PAYMENT") {
        if (paymentAttemptRef && row.status === "RESERVED"
          && await this.#intentStatus(client, orderId, paymentAttemptRef) === "CANCELLED") {
          return "replayed";
        }
        throw new OrderError("There is no open payment attempt on this order", "no_payment_attempt");
      }
      if (paymentAttemptRef && row.payment_attempt_ref !== paymentAttemptRef) {
        // A late clear for an attempt that has already been replaced. Clearing
        // the new one would open a payable order to release.
        return "stale";
      }
      const counts = await this.#intentCounts(client, orderId);
      if (counts.succeeded > 0) {
        throw new OrderError("This order has a successful payment; it will be settled, not reopened",
          "already_paid");
      }
      if (counts.live > 0) {
        throw new OrderError(
          "A payment for this order can still complete with the provider, so the attempt stays open. "
          + "Cancel it with the provider first.", "payment_in_flight");
      }
      if (await this.#openHostedCheckoutCount(client, orderId) > 0) {
        throw new OrderError(
          "A Stripe checkout for this order can still accept payment, so the attempt stays open. "
          + "Wait for Stripe to confirm that checkout has expired.", "payment_in_flight");
      }
      const { rows } = await client.query(`
        update ticketing.orders
           set status = 'RESERVED', payment_attempt_ref = null,
               points_sync_generation = points_sync_generation + 1
         where id = $1
        returning points_sync_generation
      `, [orderId]);
      if (row.points_hold_ref) {
        await this.#enqueueSync(client, orderId, memberRef, rows[0].points_sync_generation);
      }
      await this.#audit(client, {
        action: "order.payment_attempt_cleared", resourceRef: orderId, outcome: "AUTHORISED", requestId,
        payload: { generation: rows[0].points_sync_generation, paymentAttemptRef: row.payment_attempt_ref },
      });
      await this.#fault("clear:before-commit");
      return "cleared";
    });
    if (outcome === "cleared") await this.#fault("clear:after-commit");
    return this.#syncInline(orderId, memberRef, requestId);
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
      // PAYMENT WINS over a release that has not yet completed: money moved, so
      // the seat is the customer's and the pending release request is dropped
      // (recorded, not silently). A release that already completed is refused
      // above (RELEASED cannot be settled) and lands in the attention queue.
      await client.query(`
        update ticketing.orders
           set status = 'PAID', paid_at = now(), payment_attempt_ref = null,
               release_requested_reason = null, release_requested_at = null
         where id = $1
      `, [orderId]);
      if (row.release_requested_at) {
        await this.#audit(client, {
          action: "order.release_request_superseded_by_payment", resourceRef: orderId, outcome: "AUTHORISED",
          reason: row.release_requested_reason, requestId });
      }
      await this.#audit(client, {
        action: "order.paid", resourceRef: orderId, outcome: "AUTHORISED", requestId,
        payload: { payablePence: row.payable_pence, pointsApplied: row.points_applied } });
      return this.#load(client, orderId, memberRef);
    });

    // ── 2. Redeem the points, outside any transaction ────────────────────────
    if (paid.points_hold_ref && paid.points_hold_status === "HELD") {
      try {
        await this.rewards.redeem({
          memberRef, holdId: paid.points_hold_ref, orderRef: orderId, settlementRef });
      } catch (error) {
        if (error instanceof RewardsRefusedError
          && (error.code === "hold_released" || error.code === "settlement_ref_conflict")) {
          // TERMINAL, and the worst case there is: the customer paid, and the
          // points behind their discount are not there to spend. Retrying asks
          // the same question for ever, so this is recorded once and abandoned
          // to the attention queue immediately. The seat stays the customer's
          // (they paid) and the tickets are NOT issued: whether to issue them,
          // and what to do about the discount, is a decision for a person.
          await this.#tx(async (client) => {
            await this.#audit(client, {
              action: "order.points_hold_unusable_at_settlement", resourceRef: orderId,
              outcome: "FAILED", requestId,
              payload: { code: error.code, settlementRef, pointsApplied: paid.points_applied,
                holdRef: paid.points_hold_ref } });
          });
          throw this.#contradiction(
            `This order was paid, but Rewards cannot settle its points (${error.code}).`,
            "points_hold_unusable_at_settlement");
        }
        throw error;
      }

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
   * evidence that a payment cannot still land. It refuses at ANY age while a
   * payment attempt is open or ANY payment intent for the order is live or
   * succeeded — in this transaction, and again by the database
   * (`orders_release_needs_no_attempt`, `orders_release_needs_no_live_payment`).
   *
   * SEAT AFTER POINTS. An order with points is not released here: the release
   * is RECORDED as a request (which also stops any new payment starting), and
   * `syncPointsHold` returns the seat only after Rewards confirms the points
   * are released — or confirms no hold exists. The response is RELEASED if that
   * finished inline, otherwise RESERVED with `releaseRequested` set.
   *
   * Idempotent: repeating a release with the same reason returns the original
   * result; a different reason for the same order is a conflict.
   */
  async release(orderId, memberRef, reason, { requestId } = {}) {
    if (!RELEASE_REASONS.includes(reason)) {
      throw new OrderError(
        `A release reason is required and must be one of ${RELEASE_REASONS.join(", ")}. `
        + "Expiry alone is not a reason: an order may still be paid after its window closes.",
        "release_reason_required", 400);
    }
    const outcome = await this.#tx(async (client) => {
      const row = await this.#load(client, orderId, memberRef, { lock: true });
      if (row.status === "RELEASED") {
        if (row.released_reason === reason) return "final";
        throw new OrderError(`This order was already released for ${row.released_reason}`,
          "release_reason_conflict");
      }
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
      const counts = await this.#intentCounts(client, orderId);
      if (counts.succeeded > 0) {
        throw new OrderError("This order has a successful payment. Refund it; do not release it.", "already_paid");
      }
      if (counts.live > 0) {
        throw new OrderError(
          "A payment for this order can still complete with the provider. Cancel it first; nothing was released.",
          "payment_in_flight");
      }
      if (await this.#openHostedCheckoutCount(client, orderId) > 0) {
        throw new OrderError(
          "A Stripe checkout for this order can still accept payment. Wait for Stripe to confirm it expired; "
          + "nothing was released.", "payment_in_flight");
      }

      if (row.release_requested_at) {
        if (row.release_requested_reason !== reason) {
          throw new OrderError(`A release for ${row.release_requested_reason} is already in progress`,
            "release_reason_conflict");
        }
        return "requested";
      }

      if (row.points_applied === 0) {
        // No points anywhere: nothing external to confirm, so the seat goes
        // back in this transaction.
        await this.#returnInventory(client, row);
        await client.query(
          "update ticketing.orders set status = 'RELEASED', released_reason = $2, released_at = now() where id = $1",
          [orderId, reason]);
        await this.#audit(client, {
          action: "order.released", resourceRef: orderId, outcome: "AUTHORISED", reason, requestId });
        await this.#fault("release:before-commit");
        return "final";
      }

      const { rows } = await client.query(`
        update ticketing.orders
           set release_requested_reason = $2, release_requested_at = now(),
               points_sync_generation = points_sync_generation + 1
         where id = $1
        returning points_sync_generation
      `, [orderId, reason]);
      await this.#enqueueSync(client, orderId, memberRef, rows[0].points_sync_generation);
      await this.#audit(client, {
        action: "order.release_requested", resourceRef: orderId, outcome: "AUTHORISED", reason, requestId,
        payload: { generation: rows[0].points_sync_generation } });
      await this.#fault("release:before-commit");
      return "requested";
    });
    if (outcome === "final") return this.get(orderId, memberRef);
    await this.#fault("release:after-commit");
    return this.#syncInline(orderId, memberRef, requestId);
  }

  async #returnInventory(client, row) {
    const moved = await client.query(`
      update ticketing.event_inventory
         set held = held - $2, updated_at = now()
       where event_id = $1 and held >= $2
    `, [row.event_id, row.quantity]);
    if (moved.rowCount === 0) {
      throw new OrderError("This order's tickets are not recorded as held; nothing was released",
        "reservation_lost");
    }
  }

  // ── Bringing Rewards in line ────────────────────────────────────────────────

  /** Run a sync now, best effort. The local state is already committed and the
   *  queued item remains, so an unreachable or contradicting Rewards only
   *  delays convergence. Returns the order as it now stands. */
  async #syncInline(orderId, memberRef, requestId) {
    try {
      await this.syncPointsHold({ orderId, memberRef, requestId });
    } catch (error) {
      if (!(error instanceof RewardsUnavailableError || error instanceof RewardsRefusedError
        || error instanceof OrderError)) throw error;
    }
    return this.get(orderId, memberRef);
  }

  #contradiction(message, code) {
    const error = new OrderError(
      `${message} This needs a person; nothing was changed to hide it.`, code, 409);
    // TERMINAL. Retrying a contradiction just asks the same question twelve more
    // times and answers it the same way; the item is abandoned at once so it
    // reaches the attention queue while somebody can still act on it. Transient
    // failures (Rewards unreachable, a lost response) stay retryable.
    error.terminal = true;
    return error;
  }

  /** Re-read, without a lock, that a release may still go ahead. Called right
   *  before each Rewards call that would give points back. */
  async #assertStillReleasable(orderId, memberRef) {
    const fresh = await this.#load(this.pool, orderId, memberRef);
    if (fresh.status !== "RESERVED" || !fresh.release_requested_at || fresh.payment_attempt_ref) {
      throw new OrderError("The release was superseded before Rewards was asked", "release_superseded");
    }
    const counts = await this.#intentCounts(this.pool, orderId);
    if (counts.live > 0 || counts.succeeded > 0) {
      throw new OrderError("A payment for this order can still complete or already has", "payment_in_flight");
    }
    if (await this.#openHostedCheckoutCount(this.pool, orderId) > 0) {
      throw new OrderError("A hosted checkout for this order can still complete", "payment_in_flight");
    }
  }

  /**
   * Bring the Rewards hold to this order's desired state, then record it.
   *
   * NO LOCK AND NO TRANSACTION IS HELD WHILE REWARDS IS ASKED ANYTHING. The
   * steps are: read the order; INSPECT Rewards (a successful call whose response
   * was lost shows up here as already applied, and is not repeated); apply only
   * what differs; then record by compare-and-set on `points_sync_generation`.
   *
   * Superseded while working (the order's desired state changed): the newer
   * generation's item does the work, and a verification for it is enqueued too,
   * because a Rewards write from THIS run may have landed after that newer run
   * inspected. A lease that expired is never taken to mean this run stopped.
   *
   * Unknown outcome (Rewards unreachable) or a contradiction (points redeemed or
   * released for a live order, a recorded hold Rewards does not know): THROWN.
   * Nothing is released or rewritten to make the two agree.
   */
  async syncPointsHold({ orderId, memberRef, requestId }) {
    const row = await this.#load(this.pool, orderId, memberRef);
    const generation = row.points_sync_generation;
    const key = (op) => `events-order:${orderId}:g${generation}:${op}`;

    if (row.status === "PAID" || row.status === "REFUNDED") {
      // Settlement owns a paid order's hold: redeem clears the attempt.
      return this.#recordSynced(orderId, memberRef, generation, requestId, { owner: "settlement" });
    }
    if (row.status === "RELEASED") {
      return this.#verifyReleased(row, requestId);
    }

    const wantRelease = Boolean(row.release_requested_at);
    const desiredAttempt = row.status === "PENDING_PAYMENT" ? row.payment_attempt_ref : null;

    if (!wantRelease && !row.points_hold_ref) {
      // No hold recorded and nothing to give back: either no points, or the
      // hold is still being taken (COMPLETE_POINTS_HOLD owns that; an order
      // cannot open a payment until it is HELD).
      return this.#recordSynced(orderId, memberRef, generation, requestId, { owner: "none" });
    }

    // Throws when Rewards cannot be asked: unknown is not "nothing held".
    const remote = await this.rewards.inspect({ memberRef, orderRef: orderId });
    await this.#fault("sync:after-inspect");
    // Rewards records the highest decision it has applied. If that is ahead of
    // the generation this run is working on, this run is the outdated one — so
    // it records nothing and hands over to the newer generation's item, rather
    // than sending a request Rewards would refuse anyway.
    if (remote?.known && Number(remote.sourceGeneration ?? 0) > generation) {
      return this.#overtaken(orderId, memberRef, generation, requestId);
    }
    const status = remote?.known ? String(remote.status ?? "").toUpperCase() : "NONE";
    let releasedHoldId = null;

    try {
      if (status === "NONE") {
        if (row.points_hold_ref) {
          throw this.#contradiction("Rewards has no hold for this order, but one is recorded.", "points_hold_missing");
        }
        // wantRelease with no hold anywhere: nothing to give back.
      } else if (status === "REDEEMED") {
        throw this.#contradiction("Rewards reports these points as spent for an order that is not paid.",
          "points_hold_redeemed_unexpectedly");
      } else if (status === "RELEASED") {
        if (!wantRelease) {
          throw this.#contradiction("Rewards reports these points as released while the order is still live.",
            "points_hold_released_externally");
        }
        releasedHoldId = remote.holdId;
      } else if (status === "HELD") {
        if (row.points_hold_ref && remote.holdId !== row.points_hold_ref) {
          throw this.#contradiction("Rewards holds a different hold for this order than the one recorded.",
            "points_hold_mismatch");
        }
        if (wantRelease) {
          if (remote.paymentAttemptRef) {
            // Rewards still records an attempt this order no longer has. Confirm
            // afresh that nothing can pay before telling Rewards otherwise.
            await this.#assertStillReleasable(orderId, memberRef);
            await this.#rewardsWrite(() => this.rewards.clearPaymentAttempt({
              memberRef, holdId: remote.holdId, orderRef: orderId,
              paymentAttemptRef: remote.paymentAttemptRef, sourceGeneration: generation,
              idempotencyKey: key("clear") }));
          }
          await this.#assertStillReleasable(orderId, memberRef);
          await this.#rewardsWrite(() => this.rewards.release({
            memberRef, holdId: remote.holdId, orderRef: orderId, reason: row.release_requested_reason,
            sourceGeneration: generation,
            idempotencyKey: key("release") }), { alreadyDone: "hold_released" });
          releasedHoldId = remote.holdId;
        } else if ((remote.paymentAttemptRef ?? null) !== desiredAttempt
          || Number(remote.sourceGeneration ?? 0) < generation) {
          // The second condition is not redundant. If this decision asks for the
          // state Rewards is already in, writing nothing would leave Rewards'
          // fence behind — and an OLDER request still in flight would then be
          // accepted, putting back an attempt this order no longer has. So the
          // decision is stated anyway; Rewards records it and refuses anything
          // older from then on.
          await this.#rewardsWrite(() => (desiredAttempt
            ? this.rewards.attachPaymentAttempt({
              memberRef, holdId: remote.holdId, orderRef: orderId, paymentAttemptRef: desiredAttempt,
              sourceGeneration: generation, idempotencyKey: key("attach") })
            : this.rewards.clearPaymentAttempt({
              memberRef, holdId: remote.holdId, orderRef: orderId,
              // Naming an attempt only when one is open: otherwise this is the
              // confirmation that none is, which is what moves the fence.
              ...(remote.paymentAttemptRef ? { paymentAttemptRef: remote.paymentAttemptRef } : {}),
              sourceGeneration: generation,
              idempotencyKey: key("clear") })));
        }
      } else {
        throw this.#contradiction(`Rewards reported an unrecognised hold status (${status || "empty"}).`,
          "points_hold_status_unrecognised");
      }
    } catch (error) {
      // Overtaken: Rewards has applied a NEWER decision for this order than the
      // one this run carries. Nothing is recorded as synced for this generation;
      // the newer generation's item does the converging. This is the same
      // outcome as noticing it from the inspect above, for the case where the
      // newer decision landed while this run was mid-flight.
      if (error?.overtaken) return this.#overtaken(orderId, memberRef, generation, requestId);
      throw error;
    }
    await this.#fault("sync:after-rewards");

    if (wantRelease) return this.#finalizeRelease(orderId, memberRef, generation, releasedHoldId, requestId);
    return this.#recordSynced(orderId, memberRef, generation, requestId, { attempt: desiredAttempt });
  }

  /**
   * The next decision number for this order, recorded before it is used.
   *
   * Recovery paths (an abandoned order's orphan hold, a hold that arrived after
   * a release) write to Rewards outside the ordinary sync loop. They still need
   * a generation, and it has to come from the SAME counter, or a later ordinary
   * sync would carry a number Rewards has already passed and be refused as
   * outdated for ever.
   */
  async #bumpGeneration(orderId) {
    const { rows } = await this.pool.query(`
      update ticketing.orders
         set points_sync_generation = points_sync_generation + 1
       where id = $1
      returning points_sync_generation
    `, [orderId]);
    if (!rows[0]) throw new OrderError("This order no longer exists", "order_not_found", 404);
    return rows[0].points_sync_generation;
  }

  /**
   * This run carries an older decision than Rewards has applied.
   *
   * Normally that means this order moved on while the run was in flight, so the
   * newer generation's item converges and this one records nothing. If the
   * order has NOT moved on, Rewards applied a decision this service never sent,
   * which is a contradiction and belongs to a person.
   */
  async #overtaken(orderId, memberRef, generation, requestId) {
    const { rows } = await this.pool.query(
      "select points_sync_generation from ticketing.orders where id = $1", [orderId]);
    if (!rows[0] || rows[0].points_sync_generation <= generation) {
      throw this.#contradiction(
        "Rewards has applied a decision for this order that this service did not send.",
        "points_hold_generation_ahead");
    }
    return this.#recordSynced(orderId, memberRef, generation, requestId, { overtaken: true });
  }

  /** A Rewards mutation. Refusals that only a pre-existing, contradicting state
   *  can produce are contradictions; `alreadyDone` names the refusal that means
   *  the wanted outcome already holds. Transport failures propagate (unknown). */
  async #rewardsWrite(call, { alreadyDone } = {}) {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof RewardsRefusedError)) throw error;
      if (alreadyDone && error.code === alreadyDone) return null;
      // Rewards applied a NEWER decision for this order than the one this run
      // carries. Being overtaken is not a failure: the newer generation's item
      // converges, and repeating this one would only be refused again.
      if (error.code === "stale_generation") {
        const overtaken = new Error("A newer decision for this order has already been applied");
        overtaken.code = "points_sync_overtaken";
        overtaken.overtaken = true;
        throw overtaken;
      }
      if (error.code === "generation_conflict" || error.code === "payment_attempt_mismatch"
        || error.code === "hold_order_mismatch") {
        throw this.#contradiction(
          `Rewards refused this order's decision (${error.code}): ${error.message}`,
          "points_hold_decision_conflict");
      }
      if (error.code === "already_redeemed") {
        throw this.#contradiction("Rewards reports these points as spent for an order that is not paid.",
          "points_hold_redeemed_unexpectedly");
      }
      if (error.code === "hold_released") {
        throw this.#contradiction("Rewards reports these points as released while the order is still live.",
          "points_hold_released_externally");
      }
      throw error;
    }
  }

  /** Mark SYNC items for generations up to `generation` done. Items a worker is
   *  still performing keep their lease token; its completion or failure only
   *  lands on a PENDING row (payments.js), so this cannot be undone by it. */
  async #closeSyncItems(client, orderId, generation) {
    await client.query(`
      update ticketing.outbox set status = 'DONE', completed_at = now()
       where order_id = $1 and kind = 'SYNC_POINTS_HOLD' and status = 'PENDING'
         and (payload->>'generation') is not null and (payload->>'generation')::int <= $2
    `, [orderId, generation]);
  }

  async #recordSynced(orderId, memberRef, generation, requestId, detail) {
    return this.#tx(async (client) => {
      const moved = await client.query(`
        update ticketing.orders set points_synced_generation = $2
         where id = $1 and points_sync_generation = $2 and points_synced_generation < $2
        returning id
      `, [orderId, generation]);
      if (moved.rowCount === 0) {
        const { rows } = await client.query(
          "select points_sync_generation from ticketing.orders where id = $1", [orderId]);
        const current = rows[0].points_sync_generation;
        if (current > generation) {
          await this.#enqueueSync(client, orderId, memberRef, current, { suffix: `:after-${generation}` });
          return { action: "superseded", generation, current };
        }
        return { action: "already_synced", generation };
      }
      await this.#closeSyncItems(client, orderId, generation);
      await this.#audit(client, {
        action: "order.points_hold_synced", resourceRef: orderId, outcome: "AUTHORISED", requestId,
        payload: { generation, ...detail } });
      await this.#fault("sync:record-before-commit");
      return { action: "synced", generation, ...detail };
    });
  }

  async #finalizeRelease(orderId, memberRef, generation, releasedHoldId, requestId) {
    return this.#tx(async (client) => {
      const fresh = await this.#load(client, orderId, memberRef, { lock: true });
      if (fresh.status === "RELEASED") return { action: "already_released" };
      if (fresh.status !== "RESERVED" || !fresh.release_requested_at) {
        // Payment won (PAID), or the request is otherwise gone. If Rewards has
        // already released the points, settlement's redeem will refuse and the
        // settlement item escalates. Recorded here so it is not a mystery.
        await this.#audit(client, {
          action: "order.release_not_finalised", resourceRef: orderId, outcome: "FAILED", requestId,
          reason: `order is ${fresh.status}`, payload: { generation, pointsReleased: Boolean(releasedHoldId) } });
        return { action: "release_superseded", status: fresh.status };
      }
      if (fresh.points_sync_generation !== generation) {
        await this.#enqueueSync(client, orderId, memberRef, fresh.points_sync_generation,
          { suffix: `:after-${generation}` });
        return { action: "superseded", generation, current: fresh.points_sync_generation };
      }
      const counts = await this.#intentCounts(client, orderId);
      const openHosted = await this.#openHostedCheckoutCount(client, orderId);
      if (fresh.payment_attempt_ref || counts.live > 0 || counts.succeeded > 0 || openHosted > 0) {
        throw new OrderError("A payment for this order can still complete or already has; nothing was released",
          "payment_in_flight");
      }
      if (fresh.points_hold_ref && fresh.points_hold_ref !== releasedHoldId) {
        // A hold was recorded after Rewards was inspected. It has not been given
        // back, so the seat must not be either. The next run releases it.
        throw new OrderError("A points hold was recorded while the release was in progress", "points_hold_changed");
      }
      await this.#returnInventory(client, fresh);
      await client.query(`
        update ticketing.orders
           set status = 'RELEASED', released_reason = release_requested_reason, released_at = now(),
               release_requested_reason = null, release_requested_at = null,
               points_synced_generation = $2,
               points_hold_ref = coalesce(points_hold_ref, $3),
               points_hold_status = case
                 when $3::text is not null then 'RELEASED'
                 when points_applied > 0 then 'FAILED'
                 else points_hold_status end
         where id = $1
      `, [orderId, generation, releasedHoldId]);
      await this.#closeSyncItems(client, orderId, generation);
      // One more look later, for a hold that lands after this (a `reserve`
      // that was still in flight when Rewards was inspected).
      await this.#enqueueReleaseVerification(client, orderId, memberRef);
      await this.#audit(client, {
        action: "order.released", resourceRef: orderId, outcome: "AUTHORISED",
        reason: fresh.release_requested_reason, requestId,
        payload: { generation, pointsHoldReleased: Boolean(releasedHoldId) } });
      await this.#fault("release:finalize-before-commit");
      return { action: "released", generation };
    });
  }

  /**
   * An order that is already RELEASED: make sure Rewards is not still holding
   * its points (a hold that landed after the release looked, or an attempt
   * flag left behind). Gives points back; never changes the seat.
   */
  async #verifyReleased(row, requestId) {
    if (row.points_applied === 0) return { action: "no_points" };
    const remote = await this.rewards.inspect({ memberRef: row.member_ref, orderRef: row.id });
    const status = remote?.known ? String(remote.status ?? "").toUpperCase() : "NONE";
    if (status === "NONE") return { action: "nothing_held" };
    if (status === "REDEEMED") {
      throw this.#contradiction("Rewards reports these points as spent for a released order.",
        "points_hold_redeemed_unexpectedly");
    }
    if (status === "HELD") {
      const clearGeneration = remote.paymentAttemptRef ? await this.#bumpGeneration(row.id) : 0;
      if (remote.paymentAttemptRef) {
        await this.#rewardsWrite(() => this.rewards.clearPaymentAttempt({
          memberRef: row.member_ref, holdId: remote.holdId, orderRef: row.id,
          paymentAttemptRef: remote.paymentAttemptRef,
          sourceGeneration: clearGeneration,
          idempotencyKey: `events-order:${row.id}:g${clearGeneration}:clear` }));
      }
      const releaseGeneration = await this.#bumpGeneration(row.id);
      await this.#rewardsWrite(() => this.rewards.release({
        memberRef: row.member_ref, holdId: remote.holdId, orderRef: row.id,
        reason: row.released_reason ?? "ORDER_ABANDONED", sourceGeneration: releaseGeneration,
        idempotencyKey: `events-order:${row.id}:g${releaseGeneration}:release` }),
      { alreadyDone: "hold_released" });
    } else if (status !== "RELEASED") {
      throw this.#contradiction(`Rewards reported an unrecognised hold status (${status || "empty"}).`,
        "points_hold_status_unrecognised");
    }
    await this.#tx(async (client) => {
      const updated = await client.query(`
        update ticketing.orders
           set points_hold_ref = coalesce(points_hold_ref, $2), points_hold_status = 'RELEASED'
         where id = $1 and status = 'RELEASED' and points_hold_status in ('HELD','FAILED','PENDING')
           and (points_hold_ref is null or points_hold_ref = $2)
        returning id
      `, [row.id, remote.holdId]);
      if (updated.rowCount > 0 || status === "HELD") {
        await this.#audit(client, {
          action: "order.points_released_after_release", resourceRef: row.id, outcome: "AUTHORISED", requestId,
          payload: { rewardsStatusBefore: status } });
      }
    });
    return { action: status === "HELD" ? "late_hold_released" : "already_released" };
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

  /**
   * Staff: the orders placed against ONE event.
   *
   * A READ, and only a read. Administration needs this to answer the question
   * the allocation rule raises: a change refused as "below the 12 already
   * committed" is unactionable if there is no way to see those twelve.
   *
   * `memberRef` is included because it is what every existing staff recovery
   * operation already requires in its body, and nothing tells anyone what it
   * is. It is an OPAQUE reference from the identity domain — the schema forbids
   * it from being a name, an email or a balance, and nothing here resolves it
   * to a person.
   */
  async listForEvent(eventId, { limit = 100, now = new Date() } = {}) {
    const { rows } = await this.pool.query(`
      select ${ORDER_FIELDS.map((f) => `o.${f}`).join(", ")},
             (select count(*) from ticketing.tickets t where t.order_id = o.id)::int as ticket_count
        from ticketing.orders o
       where o.event_id = $1
       order by o.created_at desc
       limit $2
    `, [eventId, Math.min(Math.max(limit, 1), 200)]);
    return rows.map((row) => ({
      ...toOrderView(row, [], now),
      memberRef: row.member_ref,
      ticketCount: row.ticket_count,
    }));
  }

  /**
   * Staff: one order by id, with no member scope.
   *
   * Deliberately a separate method rather than a flag on `get(orderId,
   * memberRef)`. A boolean that switches ownership checking off is one careless
   * caller away from serving a customer somebody else's order; a differently
   * named method, reachable only from an authorized staff route, cannot be
   * reached that way by accident.
   */
  async getForStaff(orderId, { now = new Date() } = {}) {
    const { rows } = await this.pool.query(
      `select ${ORDER_COLUMNS} from ticketing.orders where id = $1`, [orderId]);
    const row = rows[0];
    if (!row) throw new OrderError("Order not found", "order_not_found", 404);
    const lines = await this.pool.query(
      `select ordinal, regular_pence, minimum_pence, discount_pence, points_applied, payable_pence
         from ticketing.order_lines where order_id = $1 order by ordinal`, [orderId]);
    return { ...toOrderView(row, lines.rows, now), memberRef: row.member_ref };
  }
}

export { PricingRefusedError };
