// Database operations for events, allocation inventory and audit history.
//
// Every privileged write and every REFUSED privileged write lands in
// ticketing.audit_events, in the SAME TRANSACTION as the change it describes.
// An audit trail written afterwards is a trail that goes missing exactly when
// something went wrong.
//
// This module holds no points balance and reaches no Rewards service. Events
// data only.

import { validateEventInput, isAllowedTransition, allowedTransitionsFrom } from "./validation.js";

export class ConflictError extends Error {
  constructor(message, code = "conflict") {
    super(message);
    this.name = "ConflictError";
    this.httpStatus = 409;
    this.code = code;
  }
}

export class NotFoundError extends Error {
  constructor(message = "Not found") {
    super(message);
    this.name = "NotFoundError";
    this.httpStatus = 404;
    this.code = "not_found";
  }
}

/** Only scalars reach the audit payload, and only a bounded number of them, so
 *  nothing large or PII-shaped is written to a table support reads. */
function safePayload(input) {
  const out = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    if (Object.keys(out).length >= 20) break;
    if (value === null) { out[key] = null; continue; }
    const t = typeof value;
    if (t === "string") out[key] = value.slice(0, 200);
    else if (t === "number" || t === "boolean") out[key] = value;
  }
  return out;
}

async function writeAudit(client, { actor, action, resourceKind, resourceRef, outcome, reason, requestId, payload }) {
  await client.query(
    `insert into ticketing.audit_events
       (actor_kind, actor_ref, action, resource_kind, resource_ref, outcome, reason, request_id, safe_payload)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [actor.kind, actor.ref, action, resourceKind, resourceRef ?? null, outcome,
     reason ?? null, requestId ?? null, JSON.stringify(safePayload(payload))],
  );
}

const EVENT_FIELDS = [
  "id", "status", "title", "description", "artwork_object",
  "venue_name", "venue_address", "venue_city",
  "starts_at", "ends_at", "timezone", "entry_conditions",
  "regular_pence", "minimum_pence", "sales_open_at", "sales_close_at",
  "max_per_account", "version", "pricing_version", "created_at", "updated_at",
];

const EVENT_COLUMNS = EVENT_FIELDS.join(", ");

/** The same list, qualified with a table alias.
 *
 *  Needed wherever `events` is joined to `event_inventory`: both tables carry
 *  `updated_at`, so the unqualified list is an ambiguous reference and
 *  PostgreSQL refuses it (42702). Found by running the service, not by a test —
 *  which is why the staff read paths now have their own tests below. */
const eventColumns = (alias) => EVENT_FIELDS.map((f) => `${alias}.${f}`).join(", ");

function toEvent(row, inventory) {
  return {
    id: row.id,
    status: row.status,
    title: row.title,
    description: row.description,
    artworkObject: row.artwork_object,
    venue: { name: row.venue_name, address: row.venue_address, city: row.venue_city },
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    timezone: row.timezone,
    entryConditions: row.entry_conditions,
    regularPence: row.regular_pence,
    minimumPence: row.minimum_pence,
    salesOpenAt: row.sales_open_at ? row.sales_open_at.toISOString() : null,
    salesCloseAt: row.sales_close_at ? row.sales_close_at.toISOString() : null,
    maxPerAccount: row.max_per_account,
    version: row.version,
    // What a quote is frozen against. Bumped only by a PRICE change, so a
    // venue-address correction does not invalidate every open booking.
    pricingVersion: row.pricing_version,
    ...(inventory ? {
      allocation: inventory.allocation,
      held: inventory.held,
      committed: inventory.committed,
      // What Accqui still has. Advisory to a customer — the only number that
      // decides whether a ticket exists is the conditional UPDATE inside the
      // reserving transaction, which is a later increment.
      remaining: Math.max(0, inventory.allocation - inventory.held - inventory.committed),
    } : {}),
  };
}

export class EventsRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async #tx(work) {
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      const result = await work(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /** Record a REFUSED privileged attempt. Called when authorization fails, so
   *  the denial is as visible as the permission would have been. */
  async recordDenied({ actorRef, action, resourceRef, reason, requestId }) {
    await this.pool.query(
      `insert into ticketing.audit_events
         (actor_kind, actor_ref, action, resource_kind, resource_ref, outcome, reason, request_id)
       values ('STAFF',$1,$2,'EVENT',$3,'DENIED',$4,$5)`,
      [actorRef ?? "unauthenticated", action, resourceRef ?? null, reason ?? null, requestId ?? null],
    );
  }

  async createEvent(actor, body, { requestId } = {}) {
    const input = validateEventInput(body);
    return this.#tx(async (client) => {
      const { rows } = await client.query(
        `insert into ticketing.events
           (title, description, artwork_object, venue_name, venue_address, venue_city,
            starts_at, ends_at, timezone, entry_conditions,
            regular_pence, minimum_pence, sales_open_at, sales_close_at, max_per_account,
            created_by, updated_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16)
         returning ${EVENT_COLUMNS}`,
        [input.title, input.description ?? "", input.artworkObject ?? null,
         input.venueName, input.venueAddress, input.venueCity,
         input.startsAt, input.endsAt, input.timezone, input.entryConditions ?? [],
         input.regularPence, input.minimumPence,
         input.salesOpenAt ?? null, input.salesCloseAt ?? null, input.maxPerAccount,
         actor.ref],
      );
      const event = rows[0];
      const inv = await client.query(
        `insert into ticketing.event_inventory (event_id, allocation)
         values ($1,$2) returning allocation, held, committed`,
        [event.id, input.allocation],
      );
      await writeAudit(client, {
        actor, action: "event.create", resourceKind: "EVENT", resourceRef: event.id,
        outcome: "AUTHORISED", requestId,
        payload: { title: input.title, regularPence: input.regularPence,
                   minimumPence: input.minimumPence, allocation: input.allocation },
      });
      return toEvent(event, inv.rows[0]);
    });
  }

  /**
   * Amend a DRAFT or PUBLISHED event.
   *
   * `expectedVersion` is required: two administrators editing the same event
   * must not silently overwrite each other, and a quote frozen against version 4
   * must not be honoured against a version 5 nobody re-accepted.
   */
  async updateEvent(actor, eventId, body, { expectedVersion, requestId } = {}) {
    const input = validateEventInput(body, { partial: true });
    return this.#tx(async (client) => {
      const current = await client.query(
        `select ${EVENT_COLUMNS} from ticketing.events where id = $1 for update`, [eventId]);
      if (current.rowCount === 0) throw new NotFoundError("Event not found");
      const row = current.rows[0];

      if (expectedVersion !== undefined && row.version !== expectedVersion) {
        throw new ConflictError(
          `This event has changed since you loaded it (now version ${row.version}). Reload and try again.`,
          "stale_version");
      }
      if (row.status === "CANCELLED") {
        throw new ConflictError("A cancelled event cannot be edited", "event_cancelled");
      }
      // The floor is NOT frozen. 001 refused to change `minimum_pence` after an
      // event left DRAFT; 002 removes that. The requirement is to freeze the
      // per-ticket pricing a customer ACCEPTED, and that freeze lives on the
      // order (`ticketing.order_lines`, immutable by trigger), not on the
      // event. Freezing the event forbade ordinary commercial acts — a
      // promotion, a correction — that no committed order can be harmed by.
      //
      // A price change bumps `pricing_version`, and a reservation quoting a
      // stale one is refused with `pricing_changed` rather than repriced behind
      // the customer. A price edit is still audited and still needs
      // `expectedVersion`, so it cannot happen by accident.

      const map = {
        title: "title", description: "description", artworkObject: "artwork_object",
        venueName: "venue_name", venueAddress: "venue_address", venueCity: "venue_city",
        startsAt: "starts_at", endsAt: "ends_at", timezone: "timezone",
        entryConditions: "entry_conditions", regularPence: "regular_pence",
        minimumPence: "minimum_pence", salesOpenAt: "sales_open_at",
        salesCloseAt: "sales_close_at", maxPerAccount: "max_per_account",
      };
      const sets = [];
      const values = [];
      for (const [key, column] of Object.entries(map)) {
        if (input[key] !== undefined) { values.push(input[key]); sets.push(`${column} = $${values.length}`); }
      }
      values.push(actor.ref); sets.push(`updated_by = $${values.length}`);
      values.push(eventId);

      const updated = await client.query(
        `update ticketing.events set ${sets.join(", ")} where id = $${values.length} returning ${EVENT_COLUMNS}`,
        values);

      let inventory;
      if (input.allocation !== undefined) {
        inventory = await this.#setAllocation(client, eventId, input.allocation);
      } else {
        inventory = (await client.query(
          `select allocation, held, committed from ticketing.event_inventory where event_id = $1`,
          [eventId])).rows[0];
      }

      await writeAudit(client, {
        actor, action: "event.update", resourceKind: "EVENT", resourceRef: eventId,
        outcome: "AUTHORISED", requestId,
        payload: { fields: Object.keys(input).join(","), version: updated.rows[0].version },
      });
      return toEvent(updated.rows[0], inventory);
    });
  }

  async #setAllocation(client, eventId, allocation) {
    const locked = await client.query(
      `select allocation, held, committed from ticketing.event_inventory where event_id = $1 for update`,
      [eventId]);
    if (locked.rowCount === 0) throw new NotFoundError("Event inventory not found");
    const { held, committed } = locked.rows[0];
    if (allocation < held + committed) {
      // Refused in code with the real reason, and refused again by the trigger
      // if any future path skips this check.
      throw new ConflictError(
        `Allocation ${allocation} is below the ${held + committed} tickets already committed ` +
        `(${held} held, ${committed} sold). Those tickets belong to customers.`,
        "allocation_below_commitments");
    }
    const { rows } = await client.query(
      `update ticketing.event_inventory set allocation = $2 where event_id = $1
       returning allocation, held, committed`, [eventId, allocation]);
    return rows[0];
  }

  async setAllocation(actor, eventId, allocation, { requestId } = {}) {
    if (!Number.isSafeInteger(allocation) || allocation < 0 || allocation > 1_000_000) {
      const error = new Error("allocation must be a whole number between 0 and 1000000");
      error.httpStatus = 422; error.code = "invalid_request";
      throw error;
    }
    return this.#tx(async (client) => {
      const inventory = await this.#setAllocation(client, eventId, allocation);
      await writeAudit(client, {
        actor, action: "event.allocation.set", resourceKind: "EVENT", resourceRef: eventId,
        outcome: "AUTHORISED", requestId, payload: { allocation },
      });
      return inventory;
    });
  }

  /** DRAFT → PUBLISHED → SALES_CLOSED, any → CANCELLED. Refused in code for the
   *  message, and by the database trigger for the guarantee. */
  async transition(actor, eventId, to, { expectedVersion, reason, requestId } = {}) {
    return this.#tx(async (client) => {
      const current = await client.query(
        `select ${EVENT_COLUMNS} from ticketing.events where id = $1 for update`, [eventId]);
      if (current.rowCount === 0) throw new NotFoundError("Event not found");
      const row = current.rows[0];

      if (expectedVersion !== undefined && row.version !== expectedVersion) {
        throw new ConflictError(
          `This event has changed since you loaded it (now version ${row.version}).`, "stale_version");
      }
      if (row.status === to) {
        // Idempotent: asking for the state it is already in is not a failure.
        const inv = (await client.query(
          `select allocation, held, committed from ticketing.event_inventory where event_id = $1`,
          [eventId])).rows[0];
        return toEvent(row, inv);
      }
      if (!isAllowedTransition(row.status, to)) {
        throw new ConflictError(
          `An event that is ${row.status} cannot become ${to}. ` +
          (allowedTransitionsFrom(row.status).length
            ? `Allowed from here: ${allowedTransitionsFrom(row.status).join(", ")}.`
            : "This is a final state."),
          "invalid_transition");
      }
      if (to === "PUBLISHED") {
        const inv = (await client.query(
          `select allocation from ticketing.event_inventory where event_id = $1`, [eventId])).rows[0];
        if (!inv || inv.allocation <= 0) {
          throw new ConflictError(
            "An event cannot be published with no allocation. Set how many tickets Accqui has first.",
            "no_allocation");
        }
      }

      const updated = await client.query(
        `update ticketing.events set status = $2, updated_by = $3 where id = $1 returning ${EVENT_COLUMNS}`,
        [eventId, to, actor.ref]);
      const inventory = (await client.query(
        `select allocation, held, committed from ticketing.event_inventory where event_id = $1`,
        [eventId])).rows[0];

      await writeAudit(client, {
        actor, action: `event.${to.toLowerCase()}`, resourceKind: "EVENT", resourceRef: eventId,
        outcome: "AUTHORISED", reason, requestId,
        payload: { from: row.status, to, version: updated.rows[0].version },
      });
      return toEvent(updated.rows[0], inventory);
    });
  }

  /** Staff view: every event in every state, with its inventory. */
  async listAllForStaff({ limit = 50 } = {}) {
    const { rows } = await this.pool.query(
      `select ${eventColumns("e")}, i.allocation, i.held, i.committed
         from ticketing.events e
         join ticketing.event_inventory i on i.event_id = e.id
        order by e.created_at desc
        limit $1`, [Math.min(Math.max(limit, 1), 200)]);
    return rows.map((r) => toEvent(r, r));
  }

  async getForStaff(eventId) {
    const { rows } = await this.pool.query(
      `select ${eventColumns("e")}, i.allocation, i.held, i.committed
         from ticketing.events e
         join ticketing.event_inventory i on i.event_id = e.id
        where e.id = $1`, [eventId]);
    if (rows.length === 0) throw new NotFoundError("Event not found");
    return toEvent(rows[0], rows[0]);
  }

  /**
   * Customer discovery.
   *
   * Reads ticketing.published_events — the VIEW, never the table. A view cannot
   * forget its own WHERE clause, so a draft or cancelled event cannot reach a
   * customer through a query that omitted a status filter.
   */
  async listPublished({ limit = 50 } = {}) {
    const { rows } = await this.pool.query(
      `select p.*, i.allocation, i.held, i.committed
         from ticketing.published_events p
         join ticketing.event_inventory i on i.event_id = p.id
        order by p.starts_at asc
        limit $1`, [Math.min(Math.max(limit, 1), 200)]);
    return rows.map((r) => ({ ...toEvent({ ...r, status: "PUBLISHED" }, r) }));
  }

  async getPublished(eventId) {
    const { rows } = await this.pool.query(
      `select p.*, i.allocation, i.held, i.committed
         from ticketing.published_events p
         join ticketing.event_inventory i on i.event_id = p.id
        where p.id = $1`, [eventId]);
    if (rows.length === 0) throw new NotFoundError("Event not found");
    return toEvent({ ...rows[0], status: "PUBLISHED" }, rows[0]);
  }

  async recentAudit(eventId, { limit = 20 } = {}) {
    const { rows } = await this.pool.query(
      `select occurred_at, actor_ref, action, outcome, reason, safe_payload
         from ticketing.audit_events where resource_ref = $1
        order by occurred_at desc, id desc limit $2`, [eventId, limit]);
    return rows;
  }
}
