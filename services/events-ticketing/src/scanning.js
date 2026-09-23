// Offline scanning: event staff grants, scanner devices, sales closure and pack
// readiness, pack preparation, device sync and controlled handover.
//
// Operating rules: docs/architecture/events-scanner-operating-policies.md.
// Database guarantees: db/010_offline_scanning.sql.
//
// ── THE RULES THIS FILE HOLDS ───────────────────────────────────────────────
// 1. ONE ACTIVE OFFLINE DEVICE PER EVENT. Activation is refused while another
//    device is ACTIVE; the database refuses it too.
// 2. NO REMOTE TAKEOVER. Only the ACTIVE device itself can surrender, and only
//    when every admission it recorded has reached the server and every
//    conflict is resolved. There is no endpoint that retires, replaces or
//    overrides an ACTIVE device. A lost or unreachable phone means: pause
//    digital admission and escalate.
// 3. FINAL PACK PREPARATION REQUIRES SALES CLOSURE AND RESOLVED WORK. Every
//    blocker is listed by order; there is NO parameter that excludes an order.
// 4. SERVER-RECORDED IS NOT SCANNER-ACKNOWLEDGED. A prepared pack is recorded;
//    it is acknowledged only when the device reports installing it.
// 5. A CHECKOUT DEADLINE TRIGGERS RECONCILIATION, NEVER RELEASE.
// 6. TIMING IS TEST CONFIGURATION, NEVER PRODUCTION POLICY. Production values
//    are not approved. Without an explicit development or staging timing
//    opt-in, nothing here prepares a pack or enforces a checkout deadline.
// 7. LOST STORAGE FAILS CLOSED. A device that reports lost or incomplete local
//    storage can no longer download packs or surrender, and blocks pack
//    preparation while it is the active device. It may still upload what it
//    has. Nothing recovers automatically; staff escalate (migration 011).
// 8. NO REFUND OR CANCELLATION STATE. A manual cash refund does not change a
//    ticket's validity by itself. The admission procedure for it (DECISIONS,
//    23 Sep 2026) is staff marking the ticket NOT VALID FOR ENTRY (017): the
//    next pack leaves it out, and readiness warns while any pack the phone
//    holds or may hold still lists it.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { buildPack } from "./scanner-pack.js";
import { AuthenticationError, AuthorizationError } from "./authorization.js";
import { ticketReference } from "./tickets.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STAFF_REF = /^[A-Za-z0-9:_@.-]{3,200}$/;
const MAX_SYNC_RECORDS = 500;

export class ScanningError extends Error {
  constructor(message, code, httpStatus = 409, details) {
    super(message);
    this.name = "ScanningError";
    this.code = code;
    this.httpStatus = httpStatus;
    if (details) this.details = details;
  }
}

/**
 * Scanning timing, or null. NEVER a production policy.
 *
 *   EVENTS_SCANNER_TIMING === "staging" -> staging values, in ANY runtime
 *   production, without that            -> null (values not approved)
 *   EVENTS_DEV_SCANNER !== "true"       -> null
 *   either flag set, any value bad      -> throws at startup
 *
 * ── WHY THERE IS A STAGING PATH ─────────────────────────────────────────────
 * A hosted staging deployment is NODE_ENV=production — a production BUILD, not
 * the production SITE — so the development branch is correctly closed to it,
 * and a door could never be opened there at all. `preparePack` and
 * `reconcileCheckouts` are the only two operations that require timing, so
 * without this the whole scanner is unreachable in hosted staging.
 *
 * It is a SEPARATE, EXACT flag, absent by default, and it grants nothing else:
 * the development payment simulator, Rewards adapter and member/staff identity
 * stand-ins have their own flags and none of them is read here. Turning this on
 * makes a door testable; it does not make anything else pretend.
 *
 * THE PRODUCTION SITE uses EVENTS_SCANNER_TIMING=production. It has NO
 * defaults: the three values are the owner's operating policy (DECISIONS.md,
 * O1–O3), and a production deployment refuses to start until each one is set
 * explicitly. The code provides the mechanism; the numbers are the decision.
 * "production" is accepted only under NODE_ENV=production, so a laptop or CI
 * cannot label its timing as a real policy.
 */
export function resolveScanningTiming(env = process.env) {
  const mode = env.EVENTS_SCANNER_TIMING;
  if (mode === "production" && env.NODE_ENV !== "production") {
    throw new Error('EVENTS_SCANNER_TIMING="production" is only accepted by a NODE_ENV=production deployment');
  }
  const hosted = mode === "staging" || mode === "production";
  if (!hosted) {
    if (env.NODE_ENV === "production") return null;
    if (env.EVENTS_DEV_SCANNER !== "true") return null;
  }
  const prefix = hosted ? "EVENTS_SCANNER" : "EVENTS_DEV_SCANNER";
  const because = hosted
    ? `EVENTS_SCANNER_TIMING is "${mode}"`
    : 'EVENTS_DEV_SCANNER is "true"';
  const seconds = (suffix) => {
    const name = suffix ? `${prefix}_${suffix}` : prefix;
    const raw = env[name];
    if (typeof raw !== "string" || !/^\d{1,9}$/.test(raw.trim())) {
      throw new Error(`${name} must be set to a whole number of seconds when ${because}`);
    }
    return Number(raw.trim());
  };
  return Object.freeze({
    // Named so a log line, an overview and an operator all see which it is.
    kind: hosted ? mode : "development",
    // After sales close, a checkout already in progress may still START a
    // payment for this long. Afterwards new attempts are refused and open
    // payments are reconciled with the provider.
    checkoutWindowSeconds: seconds("CHECKOUT_WINDOW_SECONDS"),
    // The earliest a pack may be prepared, measured back from the event start.
    // This is a PREPARATION bound, not a limit on pack age while scanning.
    earliestPreparationSecondsBeforeStart: seconds("EARLIEST_PREPARATION_SECONDS_BEFORE_START"),
    // Packs stay valid until the event's own end time plus this grace, so a
    // long event does not expire mid-admission.
    packGraceAfterEndSeconds: seconds("PACK_GRACE_AFTER_END_SECONDS"),
  });
}

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest();
const iso = (d) => (d ? new Date(d).toISOString() : null);

export class ScanningRepository {
  /**
   * `recordPayments`: whether this process may WRITE payment records. The
   * booking service may; the worker may not (it only inspects the provider).
   */
  constructor(pool, { signer = null, payments = null, timing = null, recordPayments = true } = {}) {
    this.pool = pool;
    this.signer = signer;
    this.payments = payments;
    this.timing = timing;
    this.recordPayments = recordPayments;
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

  async #audit(client, { actor, action, resourceKind = "EVENT", resourceRef, outcome = "AUTHORISED", reason, requestId, payload = {} }) {
    const safe = {};
    for (const [k, v] of Object.entries(payload)) {
      if (Object.keys(safe).length >= 20) break;
      if (v === null || typeof v === "number" || typeof v === "boolean") safe[k] = v;
      else if (typeof v === "string") safe[k] = v.slice(0, 200);
    }
    await client.query(`
      insert into ticketing.audit_events
        (actor_kind, actor_ref, action, resource_kind, resource_ref, outcome, reason, request_id, safe_payload)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [actor.kind, actor.ref, action, resourceKind, resourceRef ?? null, outcome, reason ?? null, requestId ?? null,
      JSON.stringify(safe)]);
  }

  #requireTiming() {
    if (!this.timing) {
      throw new ScanningError(
        "Offline scanning timing is not configured. Production timing policies are not approved; "
        + "development requires EVENTS_DEV_SCANNER and hosted staging requires "
        + "EVENTS_SCANNER_TIMING=staging, each with its timing values.",
        "scanning_timing_unavailable", 503);
    }
    return this.timing;
  }

  // ── Grants ────────────────────────────────────────────────────────────────

  async grant(actor, eventId, { staffRef, role }, { requestId } = {}) {
    if (typeof staffRef !== "string" || !STAFF_REF.test(staffRef)) {
      throw new ScanningError("staffRef is not a valid staff reference", "invalid_request", 422);
    }
    if (!["EVENT_MANAGER", "SCANNER_OPERATOR"].includes(role)) {
      throw new ScanningError("role must be EVENT_MANAGER or SCANNER_OPERATOR", "invalid_request", 422);
    }
    return this.#tx(async (client) => {
      await this.#eventRow(client, eventId);
      const { rows } = await client.query(`
        insert into ticketing.event_staff_grants (event_id, staff_ref, role, granted_by)
        values ($1,$2,$3,$4)
        on conflict (event_id, staff_ref, role) where revoked_at is null do nothing
        returning id`, [eventId, staffRef, role, actor.ref]);
      if (rows.length) {
        await this.#audit(client, { actor, action: "event.staff_grant", resourceRef: eventId, requestId,
          payload: { staffRef, role } });
      }
      return this.listGrants(eventId, client);
    });
  }

  async revokeGrant(actor, eventId, grantId, { requestId } = {}) {
    if (!UUID.test(grantId)) throw new ScanningError("Grant not found", "not_found", 404);
    return this.#tx(async (client) => {
      const { rowCount } = await client.query(`
        update ticketing.event_staff_grants set revoked_by = $3, revoked_at = now()
         where id = $1 and event_id = $2 and revoked_at is null`, [grantId, eventId, actor.ref]);
      if (rowCount === 0) throw new ScanningError("Grant not found or already revoked", "not_found", 404);
      await this.#audit(client, { actor, action: "event.staff_revoke", resourceRef: eventId, requestId,
        payload: { grantId } });
      return this.listGrants(eventId, client);
    });
  }

  async listGrants(eventId, client = this.pool) {
    const { rows } = await client.query(`
      select id, staff_ref, role, granted_by, granted_at from ticketing.event_staff_grants
       where event_id = $1 and revoked_at is null order by granted_at`, [eventId]);
    return rows.map((r) => ({ id: r.id, staffRef: r.staff_ref, role: r.role, grantedBy: r.granted_by,
      grantedAt: iso(r.granted_at) }));
  }

  /** The actor's active roles for an event; refuses (and audits) without one of `roles`. */
  async requireRole(actor, eventId, roles, { action, requestId } = {}) {
    if (!UUID.test(eventId)) throw new ScanningError("Event not found", "not_found", 404);
    const { rows } = await this.pool.query(`
      select role from ticketing.event_staff_grants
       where event_id = $1 and staff_ref = $2 and revoked_at is null`, [eventId, actor.ref]);
    const held = rows.map((r) => r.role);
    if (!held.some((r) => roles.includes(r))) {
      await this.#audit(this.pool, { actor, action: action ?? "event_staff.denied", resourceRef: eventId,
        outcome: "DENIED", reason: `requires one of ${roles.join(", ")}`, requestId }).catch(() => {});
      throw new AuthorizationError("You do not have this role for this event.");
    }
    return held;
  }

  async eventsForStaff(actor) {
    const { rows } = await this.pool.query(`
      select e.id, e.title, e.status, e.starts_at, e.ends_at, e.venue_name,
             array_agg(distinct g.role order by g.role) as roles
        from ticketing.event_staff_grants g
        join ticketing.events e on e.id = g.event_id
       where g.staff_ref = $1 and g.revoked_at is null
       group by e.id order by e.starts_at`, [actor.ref]);
    return rows.map((r) => ({ id: r.id, title: r.title, status: r.status, startsAt: iso(r.starts_at),
      endsAt: iso(r.ends_at), venueName: r.venue_name, roles: r.roles }));
  }

  async #eventRow(client, eventId, { lock = false } = {}) {
    if (!UUID.test(eventId)) throw new ScanningError("Event not found", "not_found", 404);
    const { rows } = await client.query(`
      select id, title, status, starts_at, ends_at, venue_name, sales_closed_at, version
        from ticketing.events where id = $1 ${lock ? "for update" : ""}`, [eventId]);
    if (!rows[0]) throw new ScanningError("Event not found", "not_found", 404);
    return rows[0];
  }

  // ── Sales closure, checkout deadline and readiness ────────────────────────

  checkoutDeadline(event) {
    if (!this.timing || !event.sales_closed_at) return null;
    return new Date(event.sales_closed_at.getTime() + this.timing.checkoutWindowSeconds * 1000);
  }

  async closeSales(actor, eventId, { requestId } = {}) {
    return this.#tx(async (client) => {
      const event = await this.#eventRow(client, eventId, { lock: true });
      if (event.status === "SALES_CLOSED") return { status: "already_closed", salesClosedAt: iso(event.sales_closed_at) };
      if (event.status !== "PUBLISHED") {
        throw new ScanningError(`Sales cannot be closed for an event that is ${event.status}`, "invalid_transition");
      }
      const { rows } = await client.query(
        "update ticketing.events set status = 'SALES_CLOSED', updated_by = $2 where id = $1 returning sales_closed_at",
        [eventId, actor.ref]);
      await this.#audit(client, { actor, action: "event.sales_closed", resourceRef: eventId, requestId,
        payload: { from: event.status } });
      return { status: "closed", salesClosedAt: iso(rows[0].sales_closed_at) };
    });
  }

  /**
   * Everything that stops FINAL pack preparation, listed per order. Never a
   * reason to exclude an order: there is no such option anywhere.
   */
  async readiness(eventId, { now = new Date(), client = this.pool } = {}) {
    const event = await this.#eventRow(client, eventId);
    const blockers = [];
    const notes = [];
    const timing = this.timing;
    if (!timing) blockers.push({ code: "TIMING_NOT_CONFIGURED", message: "Scanning timing is not configured (production values are not approved)." });
    if (!this.signer) blockers.push({ code: "NO_SIGNER", message: "No ticket signing key is configured on this instance." });
    if (event.status === "CANCELLED") blockers.push({ code: "EVENT_CANCELLED", message: "The event is cancelled." });
    else if (event.status !== "SALES_CLOSED") blockers.push({ code: "SALES_OPEN", message: "Sales are still open. Close sales first." });

    const deadline = this.checkoutDeadline(event);
    if (event.status === "SALES_CLOSED" && deadline && now < deadline) {
      blockers.push({ code: "CHECKOUT_WINDOW_OPEN", message: `Checkouts already in progress may still start paying until ${deadline.toISOString()}.`,
        until: deadline.toISOString() });
    }
    if (timing) {
      const earliest = new Date(event.starts_at.getTime() - timing.earliestPreparationSecondsBeforeStart * 1000);
      if (now < earliest) blockers.push({ code: "TOO_EARLY", message: `A pack can be prepared from ${earliest.toISOString()}.`, from: earliest.toISOString() });
      const end = new Date(event.ends_at.getTime() + timing.packGraceAfterEndSeconds * 1000);
      if (now >= end) blockers.push({ code: "EVENT_OVER", message: "The event and its grace period have ended." });
    }

    const lastCheck = (await client.query(
      "select provider_succeeded, checked_by from ticketing.event_checkout_reconciliations where event_id = $1", [eventId])).rows[0];
    if (lastCheck?.provider_succeeded > 0 && lastCheck.checked_by === "WORKER") {
      blockers.push({ code: "PAYMENT_SUCCEEDED_UNRECORDED", message: `The payment provider reports ${lastCheck.provider_succeeded} payment(s) succeeded that Accqui has not recorded yet. The automatic deadline check may only look, not record. An event manager must select "Reconcile open payments now"; the customer's tickets are then issued and the pack can be prepared.` });
    }

    const unresolved = await client.query(`
      select o.id, o.status, o.fulfilment_status, o.points_hold_status, o.payment_attempt_ref,
             (select count(*)::int from ticketing.outbox x where x.order_id = o.id and x.status <> 'DONE'
                 and x.kind <> 'DELIVER_TICKETS') as open_work,
             (select count(*)::int from ticketing.outbox x where x.order_id = o.id and x.status = 'ABANDONED'
                 and x.kind <> 'DELIVER_TICKETS') as abandoned_work
        from ticketing.orders o
       where o.event_id = $1
         and (o.status in ('RESERVED','PENDING_PAYMENT')
              or (o.status = 'PAID' and o.fulfilment_status <> 'ISSUED')
              or exists (select 1 from ticketing.outbox x where x.order_id = o.id and x.status <> 'DONE'
                           and x.kind <> 'DELIVER_TICKETS'))
       order by o.created_at`, [eventId]);
    for (const o of unresolved.rows) {
      const ref = o.id.slice(0, 8);
      if (o.status === "PENDING_PAYMENT") {
        blockers.push({ code: "PAYMENT_OPEN", orderId: o.id, message: `Order ${ref}: a payment attempt is still open. Reconcile with the provider; if it cannot succeed, cancel it through the provider and release it.` });
      } else if (o.status === "RESERVED") {
        blockers.push({ code: "RESERVATION_UNRESOLVED", orderId: o.id, message: `Order ${ref}: reserved and unpaid. Release it only once no payment can succeed.` });
      } else if (o.status === "PAID" && o.fulfilment_status !== "ISSUED") {
        blockers.push({ code: "FULFILMENT_PENDING", orderId: o.id, message: `Order ${ref}: paid but tickets are not issued yet.` });
      }
      if (o.open_work > 0) {
        blockers.push({ code: o.abandoned_work > 0 ? "WORK_ABANDONED" : "WORK_PENDING", orderId: o.id,
          message: `Order ${ref}: ${o.open_work} payment or fulfilment work item(s) not finished${o.abandoned_work > 0 ? " (needs a person)" : ""}.` });
      }
    }

    // Email delivery is NOT a blocker: it never changes entitlement, and the
    // ticket is in My tickets whether or not an email went out. Shown, not hidden.
    const undelivered = await client.query(`
      select count(distinct x.order_id)::int as n from ticketing.outbox x
        join ticketing.orders o on o.id = x.order_id
       where o.event_id = $1 and x.kind = 'DELIVER_TICKETS' and x.status <> 'DONE'`, [eventId]);
    if (undelivered.rows[0].n > 0) {
      notes.push({ code: "EMAIL_DELIVERY_PENDING", message: `${undelivered.rows[0].n} order(s) have a ticket email not yet delivered. Delivery does not affect ticket validity.` });
    }

    const escalations = await client.query(`
      select count(*)::int as n from ticketing.payment_events e
        join ticketing.payment_intents p on p.provider_intent_id = e.provider_intent_id
        join ticketing.orders o on o.id = p.order_id
       where o.event_id = $1 and e.outcome = 'ESCALATED'
         and not exists (select 1 from ticketing.attention_acknowledgements k
                          where k.kind = 'PAYMENT_EVENT' and k.ref = e.provider_event_id)`, [eventId]);
    if (escalations.rows[0].n > 0) {
      notes.push({ code: "PAYMENT_ESCALATIONS", message: `${escalations.rows[0].n} payment event(s) for this event were escalated for review. They do not block preparation. Refunds and disputes are handled manually; a refunded ticket stays valid until staff mark it not valid for entry.` });
    }

    // A ticket marked not valid for entry is still admissible on the door phone
    // while ANY pack the phone may hold lists it: the one it acknowledged, or a
    // newer one prepared for it. The server record is not the phone's copy, so
    // this clears only when the phone acknowledges a pack that leaves it out
    // (tickets.js doorPackFor states the same rule per ticket). A note, not a
    // blocker — a blocker here would stop the very pack that fixes it.
    const revokedInPack = await client.query(`
      select count(distinct r.ticket_id)::int as n, min(p.pack_version) as oldest,
             max(d.acknowledged_pack_version) as acknowledged
        from ticketing.scanner_packs p
        join ticketing.scanner_devices d
          on d.id = p.device_id and d.status = 'ACTIVE' and d.authority_epoch = p.authority_epoch
        cross join lateral jsonb_array_elements(p.document->'tickets') as listed(entry)
        join ticketing.ticket_entry_revocations r on r.ticket_id = (listed.entry->>'ticketId')::uuid
       where p.event_id = $1 and p.pack_version >= coalesce(d.acknowledged_pack_version, 0)`, [eventId]);
    if (revokedInPack.rows[0].n > 0) {
      const { oldest, n, acknowledged } = revokedInPack.rows[0];
      notes.push({ code: "PACK_LISTS_REVOKED_TICKETS", packVersion: oldest, count: n, phoneAcknowledgedPackVersion: acknowledged,
        message: `${n} ticket(s) marked not valid for entry are still in a pack the door phone holds or may hold (v${oldest}). Prepare a new pack and make sure the phone downloads and acknowledges it; until then the phone would still admit them, including from a screenshot of the code.` });
    }

    const active = await client.query(
      "select id, label, storage_loss_reported_at from ticketing.scanner_devices where event_id = $1 and status = 'ACTIVE'", [eventId]);
    if (active.rowCount === 0) blockers.push({ code: "NO_ACTIVE_DEVICE", message: "No scanning device is active for this event." });
    if (active.rows[0]?.storage_loss_reported_at) {
      blockers.push({ code: "DEVICE_STORAGE_LOST", message: `"${active.rows[0].label}" reported that its stored admissions were lost or incomplete. Admissions it recorded may be missing, so no new pack can be prepared and it cannot be replaced from here. Pause digital admission and escalate.` });
    }

    return { ready: blockers.length === 0, blockers, notes, checkedAt: now.toISOString() };
  }

  /** Ask the provider about every open payment of an event whose checkout
   *  deadline has passed. The booking service records what succeeded; the
   *  worker only reports it. Nothing is ever released here. */
  async reconcileCheckouts(eventId, { now = new Date(), actor = { kind: "SYSTEM", ref: "scanning" }, requestId } = {}) {
    const timing = this.#requireTiming();
    const event = await this.#eventRow(this.pool, eventId);
    const deadline = this.checkoutDeadline(event);
    if (event.status !== "SALES_CLOSED" || !deadline || now < deadline) {
      throw new ScanningError("The checkout deadline has not passed", "checkout_window_open");
    }
    if (!this.payments) throw new ScanningError("Payments are not available on this instance", "payments_unavailable", 503);
    const { rows } = await this.pool.query(
      "select id, member_ref from ticketing.orders where event_id = $1 and status = 'PENDING_PAYMENT' order by created_at",
      [eventId]);
    let settled = 0;
    let providerSucceeded = 0;
    const results = [];
    for (const order of rows) {
      try {
        const r = this.recordPayments
          ? await this.payments.reconcile({ orderId: order.id, memberRef: order.member_ref, requestId })
          : await this.payments.inspect({ orderId: order.id });
        if (r.status === "settled_from_provider") settled += 1;
        if (r.status === "provider_succeeded_unrecorded") providerSucceeded += 1;
        results.push({ orderId: order.id, ...r });
      } catch (error) {
        results.push({ orderId: order.id, status: "error", error: String(error?.message ?? error).slice(0, 200) });
      }
    }
    const checkedBy = this.recordPayments ? "BOOKING_SERVICE" : "WORKER";
    await this.#tx(async (client) => {
      await client.query(`
        insert into ticketing.event_checkout_reconciliations
          (event_id, reconciled_at, orders_checked, settled, still_open, provider_succeeded, checked_by)
        values ($1, $2, $3, $4, $5, $6, $7)
        on conflict (event_id) do update set reconciled_at = excluded.reconciled_at,
          orders_checked = excluded.orders_checked, settled = excluded.settled, still_open = excluded.still_open,
          provider_succeeded = excluded.provider_succeeded, checked_by = excluded.checked_by`,
      [eventId, now.toISOString(), rows.length, settled, rows.length - settled, providerSucceeded, checkedBy]);
      await this.#audit(client, { actor, action: "event.checkout_reconciled", resourceRef: eventId, requestId,
        payload: { ordersChecked: rows.length, settled, providerSucceeded, checkedBy, windowSeconds: timing.checkoutWindowSeconds } });
    });
    return { ordersChecked: rows.length, settled, providerSucceeded, checkedBy, results };
  }

  /** Worker entry point: reconcile each closed event once its deadline passes. */
  async reconcileDueCheckouts({ now = new Date() } = {}) {
    if (!this.timing || !this.payments) return [];
    const { rows } = await this.pool.query(`
      select e.id from ticketing.events e
        left join ticketing.event_checkout_reconciliations r on r.event_id = e.id
       where e.status = 'SALES_CLOSED' and e.sales_closed_at is not null
         and e.sales_closed_at + make_interval(secs => $1) <= $2
         and r.event_id is null
       limit 20`, [this.timing.checkoutWindowSeconds, now.toISOString()]);
    const out = [];
    for (const { id } of rows) {
      try {
        out.push({ eventId: id, ...(await this.reconcileCheckouts(id, { now, requestId: "worker:checkout-deadline" })) });
      } catch (error) {
        out.push({ eventId: id, error: String(error?.message ?? error).slice(0, 200) });
      }
    }
    return out;
  }

  /**
   * When NEW payment attempts stop: the checkout window, counted from whichever
   * came first — staff closing sales, or the event's own `sales_close_at`. An
   * event nobody closed by hand still stops taking new payments after its
   * published close, and cancelling a closed event does not reopen payment.
   * Separate from `checkoutDeadline`, which governs pack readiness and is
   * deliberately left as it was.
   */
  paymentDeadline(event) {
    if (!this.timing) return null;
    const closes = [event.sales_closed_at, event.sales_close_at].filter(Boolean).map((d) => d.getTime());
    if (closes.length === 0) return null;
    return new Date(Math.min(...closes) + this.timing.checkoutWindowSeconds * 1000);
  }

  /** Refuse a NEW payment attempt after the checkout deadline. */
  async assertCheckoutOpen(orderId, { now = new Date() } = {}) {
    if (!this.timing) return;
    const { rows } = await this.pool.query(`
      select e.status, e.sales_closed_at, e.sales_close_at
        from ticketing.orders o join ticketing.events e on e.id = o.event_id
       where o.id = $1`, [orderId]);
    const event = rows[0];
    if (!event) return;
    const deadline = this.paymentDeadline(event);
    if (!deadline) return;
    // An attempt already open may still complete; it is reconciled, not refused.
    const live = await this.pool.query(
      "select 1 from ticketing.payment_intents where order_id = $1 and status in ('REQUIRES_PAYMENT','PROCESSING')", [orderId]);
    if (live.rowCount > 0) return;
    if (now >= deadline) {
      throw new ScanningError("Sales for this event have closed and the checkout window has ended.", "checkout_closed", 409);
    }
  }

  // ── Devices ───────────────────────────────────────────────────────────────

  async registerDevice(actor, eventId, { label }, { requestId } = {}) {
    const clean = typeof label === "string" ? label.trim() : "";
    if (clean.length < 1 || clean.length > 80) throw new ScanningError("label must be 1-80 characters", "invalid_request", 422);
    const secret = randomBytes(32).toString("base64url");
    return this.#tx(async (client) => {
      const event = await this.#eventRow(client, eventId);
      if (event.status === "CANCELLED") throw new ScanningError("The event is cancelled", "event_cancelled");
      const { rows } = await client.query(`
        insert into ticketing.scanner_devices (event_id, label, secret_sha256, registered_by)
        values ($1,$2,$3,$4) returning id, registered_at`, [eventId, clean, sha256(secret), actor.ref]);
      await this.#audit(client, { actor, action: "scanner.device_registered", resourceKind: "SCANNER_DEVICE",
        resourceRef: rows[0].id, requestId, payload: { eventId, label: clean } });
      // The secret is returned ONCE. Only its hash is stored.
      return { deviceId: rows[0].id, deviceSecret: secret, eventId, status: "REGISTERED" };
    });
  }

  async activateDevice(actor, eventId, deviceId, { requestId } = {}) {
    if (!UUID.test(deviceId)) throw new ScanningError("Device not found", "not_found", 404);
    return this.#tx(async (client) => {
      await this.#eventRow(client, eventId, { lock: true });
      const { rows } = await client.query(
        "select id, status from ticketing.scanner_devices where id = $1 and event_id = $2 for update", [deviceId, eventId]);
      const device = rows[0];
      if (!device) throw new ScanningError("Device not found", "not_found", 404);
      if (device.status === "ACTIVE") return this.#deviceView(client, deviceId);
      if (device.status !== "REGISTERED") {
        throw new ScanningError(`A ${device.status} device cannot be activated`, "invalid_device_state");
      }
      const active = await client.query(
        "select id, label from ticketing.scanner_devices where event_id = $1 and status = 'ACTIVE'", [eventId]);
      if (active.rowCount > 0) {
        throw new ScanningError(
          `"${active.rows[0].label}" holds this event's scanning authority. It must synchronise every admission, `
          + "resolve conflicts, disable itself and surrender before another device can be activated. A lost or "
          + "unreachable device cannot be replaced remotely: pause digital admission and escalate.",
          "device_already_active");
      }
      const epoch = (await client.query(
        "select coalesce(max(authority_epoch), 0) + 1 as next from ticketing.scanner_devices where event_id = $1",
        [eventId])).rows[0].next;
      await client.query(`
        update ticketing.scanner_devices set status = 'ACTIVE', authority_epoch = $2, activated_by = $3, activated_at = now()
         where id = $1`, [deviceId, epoch, actor.ref]);
      await this.#audit(client, { actor, action: "scanner.device_activated", resourceKind: "SCANNER_DEVICE",
        resourceRef: deviceId, requestId, payload: { eventId, authorityEpoch: epoch } });
      return this.#deviceView(client, deviceId);
    });
  }

  /** Retire a device that never became active (e.g. registered by mistake). */
  async retireDevice(actor, eventId, deviceId, { requestId } = {}) {
    if (!UUID.test(deviceId)) throw new ScanningError("Device not found", "not_found", 404);
    return this.#tx(async (client) => {
      const { rows } = await client.query(
        "select status from ticketing.scanner_devices where id = $1 and event_id = $2 for update", [deviceId, eventId]);
      if (!rows[0]) throw new ScanningError("Device not found", "not_found", 404);
      if (rows[0].status !== "REGISTERED") {
        throw new ScanningError(
          "Only a device that was never activated can be retired. An active device must surrender itself.",
          "invalid_device_state");
      }
      await client.query(
        "update ticketing.scanner_devices set status = 'RETIRED', retired_by = $2, retired_at = now() where id = $1",
        [deviceId, actor.ref]);
      await this.#audit(client, { actor, action: "scanner.device_retired", resourceKind: "SCANNER_DEVICE",
        resourceRef: deviceId, requestId, payload: { eventId } });
      return this.#deviceView(client, deviceId);
    });
  }

  async #deviceView(client, deviceId) {
    const { rows } = await client.query(`
      select d.*, (select max(pack_version) from ticketing.scanner_packs p
                    where p.device_id = d.id and p.authority_epoch = d.authority_epoch) as latest_pack_version,
             (select count(*)::int from ticketing.ticket_admissions a where a.device_id = d.id) as admissions,
             (select count(*)::int from ticketing.admission_conflicts c where c.device_id = d.id and c.resolved_at is null) as open_conflicts
        from ticketing.scanner_devices d where d.id = $1`, [deviceId]);
    const d = rows[0];
    return {
      id: d.id, eventId: d.event_id, label: d.label, status: d.status, authorityEpoch: d.authority_epoch,
      registeredBy: d.registered_by, registeredAt: iso(d.registered_at), activatedAt: iso(d.activated_at),
      surrenderedAt: iso(d.surrendered_at), retiredAt: iso(d.retired_at), lastSeenAt: iso(d.last_seen_at),
      // SERVER-RECORDED: the newest pack prepared for this device.
      latestPackVersion: d.latest_pack_version,
      // SCANNER-ACKNOWLEDGED: what the device reported installing.
      acknowledgedPackVersion: d.acknowledged_pack_version, acknowledgedAt: iso(d.acknowledged_at),
      lastSyncedSequence: d.last_synced_sequence, admissionsReceived: d.admissions, openConflicts: d.open_conflicts,
      storageLossReportedAt: iso(d.storage_loss_reported_at), storageLossReason: d.storage_loss_reason,
      storageLossLocalSequence: d.storage_loss_local_sequence,
    };
  }

  // ── Packs ─────────────────────────────────────────────────────────────────

  async preparePack(actor, eventId, { requestId, now = new Date() } = {}) {
    const timing = this.#requireTiming();
    if (!this.signer) throw new ScanningError("No ticket signing key is configured", "signer_unavailable", 503);
    return this.#tx(async (client) => {
      const event = await this.#eventRow(client, eventId, { lock: true });
      const readiness = await this.readiness(eventId, { now, client });
      if (!readiness.ready) {
        throw new ScanningError("The pack cannot be prepared yet. Every blocker must be resolved; no order can be excluded.",
          "pack_not_ready", 409, { blockers: readiness.blockers });
      }
      const device = (await client.query(
        "select id, authority_epoch from ticketing.scanner_devices where event_id = $1 and status = 'ACTIVE' for update",
        [eventId])).rows[0];

      await client.query(`
        insert into ticketing.ticket_signing_keys (key_id, trust_domain, algorithm, public_key_jwk)
        values ($1,$2,$3,$4) on conflict (key_id) do nothing`,
      [this.signer.keyId, this.signer.trustDomain, this.signer.algorithm, JSON.stringify(this.signer.publicJwk)]);

      const tickets = (await client.query(`
        select t.id, (a.record_id is not null) as admitted
          from ticketing.tickets t
          left join ticketing.ticket_admissions a on a.ticket_id = t.id
         where t.event_id = $1 and t.status = 'ACTIVE'
           and not exists (select 1 from ticketing.ticket_entry_revocations r where r.ticket_id = t.id)`, [eventId])).rows
        .map((t) => ({ ticketId: t.id, state: t.admitted ? "ADMITTED" : "ADMISSIBLE" }));

      const version = (await client.query(
        "select coalesce(max(pack_version), 0) + 1 as next from ticketing.scanner_packs where event_id = $1",
        [eventId])).rows[0].next;
      const preparedAt = now.toISOString();
      const validUntil = new Date(event.ends_at.getTime() + timing.packGraceAfterEndSeconds * 1000).toISOString();
      const pack = buildPack(this.signer, {
        eventId, scannerId: device.id, packVersion: version, authorityEpoch: device.authority_epoch,
        preparedAt, validFrom: preparedAt, validUntil, tickets,
      });
      await client.query(`
        insert into ticketing.scanner_packs (event_id, pack_version, device_id, authority_epoch, trust_domain, key_id,
          prepared_by, prepared_at, valid_from, valid_until, ticket_count, tickets_sha256, document)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [eventId, version, device.id, device.authority_epoch, pack.trustDomain, pack.keyId, actor.ref,
        pack.preparedAt, pack.validFrom, pack.validUntil, pack.ticketCount, pack.ticketsSha256, JSON.stringify(pack)]);
      await this.#audit(client, { actor, action: "scanner.pack_prepared", resourceRef: eventId, requestId,
        payload: { packVersion: version, deviceId: device.id, authorityEpoch: device.authority_epoch,
          ticketCount: pack.ticketCount, validUntil: pack.validUntil } });
      return { packVersion: version, deviceId: device.id, authorityEpoch: device.authority_epoch,
        ticketCount: pack.ticketCount, preparedAt: pack.preparedAt, validUntil: pack.validUntil,
        acknowledged: false };
    });
  }

  async overview(eventId, { now = new Date() } = {}) {
    const event = await this.#eventRow(this.pool, eventId);
    const readiness = await this.readiness(eventId, { now });
    const devices = await this.pool.query(
      "select id from ticketing.scanner_devices where event_id = $1 order by registered_at", [eventId]);
    const packs = await this.pool.query(`
      select p.pack_version, p.device_id, p.authority_epoch, p.prepared_by, p.prepared_at, p.valid_until, p.ticket_count,
             (d.acknowledged_pack_version is not null and d.acknowledged_pack_version >= p.pack_version
              and d.authority_epoch = p.authority_epoch) as acknowledged
        from ticketing.scanner_packs p join ticketing.scanner_devices d on d.id = p.device_id
       where p.event_id = $1 order by p.pack_version desc limit 10`, [eventId]);
    const counts = await this.pool.query(`
      select (select count(*)::int from ticketing.tickets where event_id = $1 and status = 'ACTIVE') as tickets,
             (select count(*)::int from ticketing.ticket_admissions where event_id = $1) as admissions`, [eventId]);
    const conflicts = await this.pool.query(`
      select record_id, ticket_id, device_id, admitted_at, received_at, existing_record_id, resolution_note, resolved_by, resolved_at
        from ticketing.admission_conflicts where event_id = $1 order by received_at desc limit 50`, [eventId]);
    const reconciliation = await this.pool.query(
      "select reconciled_at, orders_checked, settled, still_open from ticketing.event_checkout_reconciliations where event_id = $1",
      [eventId]);
    const deviceViews = [];
    for (const { id } of devices.rows) deviceViews.push(await this.#deviceView(this.pool, id));
    const deadline = this.checkoutDeadline(event);
    return {
      event: { id: event.id, title: event.title, status: event.status, startsAt: iso(event.starts_at),
        endsAt: iso(event.ends_at), venueName: event.venue_name, salesClosedAt: iso(event.sales_closed_at) },
      // The kind names which test configuration answered; the warning does not
        // depend on it. A label is presentation, and must not be able to fail the
        // overview — a timing object without a kind still says "not approved".
        timing: this.timing
          ? { ...this.timing,
            label: this.timing.kind === "production"
              ? "PRODUCTION timing — the values configured for this deployment"
              : `${String(this.timing.kind ?? "TEST").toUpperCase()} timing — production values are not approved` }
          : null,
      checkoutDeadline: iso(deadline),
      checkoutReconciliation: reconciliation.rows[0] ? {
        reconciledAt: iso(reconciliation.rows[0].reconciled_at), ordersChecked: reconciliation.rows[0].orders_checked,
        settled: reconciliation.rows[0].settled, stillOpen: reconciliation.rows[0].still_open,
        providerSucceeded: reconciliation.rows[0].provider_succeeded, checkedBy: reconciliation.rows[0].checked_by } : null,
      readiness,
      devices: deviceViews,
      packs: packs.rows.map((p) => ({ packVersion: p.pack_version, deviceId: p.device_id, authorityEpoch: p.authority_epoch,
        preparedBy: p.prepared_by, preparedAt: iso(p.prepared_at), validUntil: iso(p.valid_until), ticketCount: p.ticket_count,
        serverRecorded: true, scannerAcknowledged: p.acknowledged })),
      tickets: counts.rows[0].tickets,
      admissionsReceived: counts.rows[0].admissions,
      conflicts: conflicts.rows.map((c) => ({ recordId: c.record_id, ticketReference: ticketReference(c.ticket_id),
        deviceId: c.device_id, admittedAt: iso(c.admitted_at), receivedAt: iso(c.received_at),
        existingRecordId: c.existing_record_id, resolved: c.resolved_at !== null, resolutionNote: c.resolution_note,
        resolvedBy: c.resolved_by, resolvedAt: iso(c.resolved_at) })),
      limitations: [
        "A manual cash refund does not change a ticket's validity in the pack. The manual admission procedure for refunded tickets must be decided before live use.",
        "A lost, broken or unreachable active device cannot be replaced remotely. Pause digital admission and escalate.",
      ],
    };
  }

  async resolveConflict(actor, eventId, recordId, { note }, { requestId } = {}) {
    if (!UUID.test(recordId)) throw new ScanningError("Conflict not found", "not_found", 404);
    const clean = typeof note === "string" ? note.trim() : "";
    if (clean.length < 1 || clean.length > 1000) throw new ScanningError("A resolution note (1-1000 characters) is required", "invalid_request", 422);
    return this.#tx(async (client) => {
      const { rowCount } = await client.query(`
        update ticketing.admission_conflicts set resolution_note = $3, resolved_by = $4, resolved_at = now()
         where record_id = $1 and event_id = $2 and resolved_at is null`, [recordId, eventId, clean, actor.ref]);
      if (rowCount === 0) throw new ScanningError("Conflict not found or already resolved", "not_found", 404);
      await this.#audit(client, { actor, action: "scanner.conflict_resolved", resourceRef: eventId, requestId,
        payload: { recordId } });
      return { resolved: true };
    });
  }

  // ── Device-authenticated operations ───────────────────────────────────────

  /** `Authorization: Scanner <deviceId>.<secret>`. */
  async authenticateDevice(header) {
    const match = typeof header === "string" ? /^Scanner ([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/.exec(header) : null;
    if (!match || !UUID.test(match[1])) throw new AuthenticationError("Scanner device credentials are required");
    const { rows } = await this.pool.query(
      "select id, event_id, status, authority_epoch, secret_sha256, storage_loss_reported_at from ticketing.scanner_devices where id = $1", [match[1]]);
    const device = rows[0];
    const presented = sha256(match[2]);
    // Compare even when the device is unknown, so timing does not reveal ids.
    const expected = device?.secret_sha256 ?? Buffer.alloc(32);
    if (!timingSafeEqual(presented, expected) || !device) throw new AuthenticationError("Scanner device credentials are not valid");
    await this.pool.query("update ticketing.scanner_devices set last_seen_at = now() where id = $1", [device.id]);
    return { id: device.id, eventId: device.event_id, status: device.status, authorityEpoch: device.authority_epoch,
      storageLost: device.storage_loss_reported_at !== null };
  }

  async deviceStatus(device) {
    const view = await this.#deviceView(this.pool, device.id);
    const event = await this.#eventRow(this.pool, device.eventId);
    const other = await this.pool.query(
      "select 1 from ticketing.scanner_devices where event_id = $1 and status = 'ACTIVE' and id <> $2", [device.eventId, device.id]);
    return { device: view, otherDeviceActive: other.rowCount > 0, event: { id: event.id, title: event.title, status: event.status,
      startsAt: iso(event.starts_at), endsAt: iso(event.ends_at), venueName: event.venue_name } };
  }

  #requireActive(device, { allowStorageLoss = false } = {}) {
    if (device.status !== "ACTIVE") {
      throw new ScanningError(`This device is ${device.status} and holds no scanning authority`, "device_not_active", 403);
    }
    if (device.storageLost && !allowStorageLoss) {
      throw new ScanningError(
        "This device reported lost or incomplete storage. It cannot continue scanning, download a pack or hand over. "
        + "Pause digital admission and escalate.", "device_storage_lost", 409);
    }
  }

  async latestPackForDevice(device) {
    this.#requireActive(device);
    const { rows } = await this.pool.query(`
      select document from ticketing.scanner_packs
       where device_id = $1 and authority_epoch = $2 order by pack_version desc limit 1`,
    [device.id, device.authorityEpoch]);
    if (!rows[0]) throw new ScanningError("No pack has been prepared for this device yet", "no_pack", 404);
    // The keys of the pack's OWN domain, never another's: a production pack
    // ships production keys only, and a staging pack development keys only.
    const packDomain = rows[0].document.trustDomain;
    const keys = await this.pool.query(`
      select key_id, trust_domain, algorithm, public_key_jwk from ticketing.ticket_signing_keys
       where trust_domain = $1 order by created_at`, [packDomain]);
    const event = await this.#eventRow(this.pool, device.eventId);
    return {
      pack: rows[0].document,
      verificationKeys: { trustDomain: packDomain,
        keys: keys.rows.map((k) => ({ keyId: k.key_id, trustDomain: k.trust_domain, algorithm: k.algorithm, publicJwk: k.public_key_jwk })) },
      event: { id: event.id, title: event.title, startsAt: iso(event.starts_at), endsAt: iso(event.ends_at), venueName: event.venue_name },
    };
  }

  async acknowledgePack(device, { packVersion }, { requestId } = {}) {
    this.#requireActive(device);
    if (!Number.isInteger(packVersion) || packVersion < 1) throw new ScanningError("packVersion is required", "invalid_request", 422);
    return this.#tx(async (client) => {
      const exists = await client.query(
        "select 1 from ticketing.scanner_packs where device_id = $1 and authority_epoch = $2 and pack_version = $3",
        [device.id, device.authorityEpoch, packVersion]);
      if (exists.rowCount === 0) throw new ScanningError("No such pack for this device", "no_pack", 404);
      const { rows } = await client.query(`
        update ticketing.scanner_devices
           set acknowledged_pack_version = greatest(coalesce(acknowledged_pack_version, 0), $2),
               acknowledged_at = case when coalesce(acknowledged_pack_version, 0) < $2 then now() else acknowledged_at end
         where id = $1 returning acknowledged_pack_version, acknowledged_at`, [device.id, packVersion]);
      await this.#audit(client, { actor: { kind: "SCANNER_DEVICE", ref: device.id }, action: "scanner.pack_acknowledged",
        resourceKind: "SCANNER_DEVICE", resourceRef: device.id, requestId, payload: { packVersion } });
      return { acknowledgedPackVersion: rows[0].acknowledged_pack_version, acknowledgedAt: iso(rows[0].acknowledged_at) };
    });
  }

  /**
   * Receive admission records. Idempotent by record id: re-sending a record
   * already received changes nothing and answers `duplicate`. A second
   * admission for an already-admitted ticket is stored as a CONFLICT.
   */
  async syncAdmissions(device, { records }, { requestId } = {}) {
    // Uploading what survived is allowed even after a storage loss: it is evidence.
    this.#requireActive(device, { allowStorageLoss: true });
    if (!Array.isArray(records) || records.length > MAX_SYNC_RECORDS) {
      throw new ScanningError(`records must be an array of at most ${MAX_SYNC_RECORDS}`, "invalid_request", 422);
    }
    const results = [];
    for (const r of records) {
      results.push(await this.#syncOne(device, r, requestId));
    }
    const contiguous = await this.#contiguousSequence(device.id);
    await this.pool.query(
      "update ticketing.scanner_devices set last_synced_sequence = greatest(last_synced_sequence, $2) where id = $1",
      [device.id, contiguous]);
    return { results, lastSyncedSequence: contiguous };
  }

  async #contiguousSequence(deviceId) {
    const { rows } = await this.pool.query(`
      select sequence from ticketing.ticket_admissions where device_id = $1
      union all select sequence from ticketing.admission_conflicts where device_id = $1
      order by 1`, [deviceId]);
    let n = 0;
    for (const { sequence } of rows) {
      if (sequence === n + 1) n = sequence;
      else if (sequence > n + 1) break;
    }
    return n;
  }

  async #syncOne(device, r, requestId) {
    const shapeOk = r && typeof r === "object" && UUID.test(r.recordId ?? "") && r.scannerId === device.id
      && r.authorityEpoch === device.authorityEpoch && r.eventId === device.eventId && UUID.test(r.ticketId ?? "")
      && Number.isInteger(r.packVersion) && r.packVersion >= 1 && Number.isInteger(r.sequence) && r.sequence >= 1
      && typeof r.admittedAt === "string" && !Number.isNaN(Date.parse(r.admittedAt));
    if (!shapeOk) return { recordId: r?.recordId ?? null, status: "rejected", reason: "invalid_record" };

    return this.#tx(async (client) => {
      const prior = await client.query(`
        select 'admission' as kind, ticket_id, sequence from ticketing.ticket_admissions where record_id = $1
        union all
        select 'conflict', ticket_id, sequence from ticketing.admission_conflicts where record_id = $1`, [r.recordId]);
      if (prior.rowCount > 0) {
        const p = prior.rows[0];
        if (p.ticket_id !== r.ticketId || p.sequence !== r.sequence) {
          return { recordId: r.recordId, status: "rejected", reason: "record_id_reused" };
        }
        return { recordId: r.recordId, status: p.kind === "conflict" ? "duplicate_conflict" : "duplicate" };
      }
      const pack = await client.query(
        "select 1 from ticketing.scanner_packs where event_id = $1 and pack_version = $2 and device_id = $3 and authority_epoch = $4",
        [device.eventId, r.packVersion, device.id, device.authorityEpoch]);
      if (pack.rowCount === 0) return { recordId: r.recordId, status: "rejected", reason: "unknown_pack" };
      const ticket = await client.query("select 1 from ticketing.tickets where id = $1 and event_id = $2", [r.ticketId, device.eventId]);
      if (ticket.rowCount === 0) return { recordId: r.recordId, status: "rejected", reason: "unknown_ticket" };
      const seq = await client.query(`
        select 1 from ticketing.ticket_admissions where device_id = $1 and sequence = $2
        union all select 1 from ticketing.admission_conflicts where device_id = $1 and sequence = $2`, [device.id, r.sequence]);
      if (seq.rowCount > 0) return { recordId: r.recordId, status: "rejected", reason: "sequence_reused" };

      await client.query("savepoint admission");
      try {
        await client.query(`
          insert into ticketing.ticket_admissions
            (record_id, event_id, ticket_id, device_id, authority_epoch, pack_version, sequence, admitted_at)
          values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [r.recordId, device.eventId, r.ticketId, device.id, device.authorityEpoch, r.packVersion, r.sequence, r.admittedAt]);
        await client.query("release savepoint admission");
        await this.#audit(client, { actor: { kind: "SCANNER_DEVICE", ref: device.id }, action: "scanner.admission_received",
          resourceKind: "TICKET", resourceRef: r.ticketId, requestId, payload: { recordId: r.recordId, sequence: r.sequence } });
        return { recordId: r.recordId, status: "accepted" };
      } catch (error) {
        await client.query("rollback to savepoint admission");
        if (error?.code !== "23505" || error?.constraint !== "admission_one_per_ticket") throw error;
      }
      const existing = await client.query("select record_id from ticketing.ticket_admissions where ticket_id = $1", [r.ticketId]);
      await client.query(`
        insert into ticketing.admission_conflicts
          (record_id, event_id, ticket_id, device_id, authority_epoch, pack_version, sequence, admitted_at, existing_record_id)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [r.recordId, device.eventId, r.ticketId, device.id, device.authorityEpoch, r.packVersion, r.sequence, r.admittedAt,
        existing.rows[0].record_id]);
      await this.#audit(client, { actor: { kind: "SCANNER_DEVICE", ref: device.id }, action: "scanner.admission_conflict",
        resourceKind: "TICKET", resourceRef: r.ticketId, requestId, payload: { recordId: r.recordId } });
      return { recordId: r.recordId, status: "conflict" };
    });
  }

  /**
   * The phone found its local storage missing or incomplete. Recorded once and
   * permanently; the device is then blocked from packs and handover. Nothing is
   * recovered or replaced automatically.
   */
  async reportStorageLoss(device, { reason, localSequence }, { requestId } = {}) {
    if (device.status !== "ACTIVE" && device.status !== "REGISTERED") {
      throw new ScanningError(`This device is ${device.status}`, "device_not_active", 403);
    }
    const REASONS = ["DEVICE_RECORD_MISSING", "JOURNAL_INCOMPLETE", "BEHIND_SERVER", "STORE_UNAVAILABLE"];
    if (!REASONS.includes(reason)) throw new ScanningError(`reason must be one of ${REASONS.join(", ")}`, "invalid_request", 422);
    const local = Number.isInteger(localSequence) && localSequence >= 0 ? localSequence : null;
    return this.#tx(async (client) => {
      const { rowCount } = await client.query(`
        update ticketing.scanner_devices
           set storage_loss_reported_at = now(), storage_loss_reason = $2, storage_loss_local_sequence = $3
         where id = $1 and storage_loss_reported_at is null`, [device.id, reason, local]);
      if (rowCount > 0) {
        await this.#audit(client, { actor: { kind: "SCANNER_DEVICE", ref: device.id }, action: "scanner.storage_loss_reported",
          resourceKind: "SCANNER_DEVICE", resourceRef: device.id, requestId, outcome: "FAILED",
          reason: "Local scanner storage lost or incomplete; escalate", payload: { eventId: device.eventId, reason, localSequence: local } });
      }
      return { reported: true, firstReport: rowCount > 0, device: await this.#deviceView(client, device.id) };
    });
  }

  /**
   * Controlled handover, step 4 of 4. The device has already synchronised,
   * conflicts are resolved, and it has DISABLED ITSELF LOCALLY before calling.
   * The server checks what it can: every sequence up to the device's claimed
   * last one has arrived, nothing beyond it exists, and no conflict is open.
   */
  async surrender(device, { lastSequence, disabledLocallyAt }, { requestId } = {}) {
    this.#requireActive(device);
    if (!Number.isInteger(lastSequence) || lastSequence < 0) {
      throw new ScanningError("lastSequence is required", "invalid_request", 422);
    }
    if (typeof disabledLocallyAt !== "string" || Number.isNaN(Date.parse(disabledLocallyAt))) {
      throw new ScanningError("The device must disable itself locally before surrendering", "not_disabled_locally", 422);
    }
    return this.#tx(async (client) => {
      await client.query("select id from ticketing.scanner_devices where id = $1 for update", [device.id]);
      const contiguous = await this.#contiguousSequence(device.id);
      const total = (await client.query(`
        select (select count(*) from ticketing.ticket_admissions where device_id = $1)
             + (select count(*) from ticketing.admission_conflicts where device_id = $1) as n`, [device.id])).rows[0].n;
      if (contiguous !== lastSequence || Number(total) !== lastSequence) {
        throw new ScanningError(
          `Not every admission has reached the server (device reports ${lastSequence}, server has ${contiguous} in order). `
          + "Synchronise again before surrendering.", "admissions_not_synchronised");
      }
      const open = await client.query(
        "select count(*)::int as n from ticketing.admission_conflicts where device_id = $1 and resolved_at is null", [device.id]);
      if (open.rows[0].n > 0) {
        throw new ScanningError(`${open.rows[0].n} admission conflict(s) must be resolved by an event manager first.`,
          "conflicts_unresolved");
      }
      await client.query(
        "update ticketing.scanner_devices set status = 'SURRENDERED', surrendered_at = now() where id = $1", [device.id]);
      await this.#audit(client, { actor: { kind: "SCANNER_DEVICE", ref: device.id }, action: "scanner.device_surrendered",
        resourceKind: "SCANNER_DEVICE", resourceRef: device.id, requestId,
        payload: { eventId: device.eventId, lastSequence, disabledLocallyAt } });
      return { status: "SURRENDERED", lastSequence };
    });
  }
}
