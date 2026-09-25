// Ticket issuance, My tickets, and delivery.
//
// Design and the conflicts it reconciles: docs/architecture/events-tickets.md.
//
// ── THE RULES THIS FILE EXISTS TO HOLD ──────────────────────────────────────
//
// 1. ISSUE ONLY WHAT THE BACKEND CONFIRMED. A PAID order is not enough on its
//    own — a development settlement sets PAID with no payment. Issuance needs a
//    SUCCEEDED, amount-matched payment AND, when points were applied, Rewards
//    reporting that order's hold REDEEMED. The database re-checks all of it.
//
// 2. EVERYTHING SLOW HAPPENS BEFORE THE TRANSACTION. The Rewards call and the
//    signing run first; the transaction only writes. A worker that crashes
//    anywhere leaves either nothing or everything, never part of an issuance.
//
// 3. ONCE. The issuance row's primary key is the order id. A second issuer —
//    a retry, a replayed outbox item, a second worker — loses that insert and
//    returns the tickets the first one created.
//
// 4. DELIVERY IS NOT ENTITLEMENT. Delivery reads stored tickets and writes only
//    its own row. It cannot create, re-sign or remove a ticket.
//
// 5. OWNERSHIP IS IN THE WHERE CLAUSE. Someone else's order is not found, not
//    forbidden, so an order id is not an oracle.

import { randomUUID } from "node:crypto";
import { MailAttemptError, renderTicketEmail, ticketEmailVars } from "./ticket-mail.js";
import { verifyCredential } from "./ticket-credentials.js";

export class TicketError extends Error {
  constructor(message, code, httpStatus = 409) {
    super(message);
    this.name = "TicketError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

/** A short, human-readable reference for support and the door. Derived from
 *  the ticket id, so it is not a second identifier that could disagree. */
/** Delivery states that mean "do not send this again". UNKNOWN is here too:
 *  the outcome is unresolved, and resending is precisely what must not happen
 *  automatically. It is settled by a person, not by a retry. */
const SETTLED_DELIVERY = new Set([
  "CAPTURED", "ACCEPTED", "DELIVERED", "SUPPRESSED", "UNKNOWN",
]);

/**
 * How long a provider is assumed to recognise a repeat of the same message.
 *
 * CONFIGURATION, NOT A CLAIM. It must be set to the provider's own documented
 * idempotency window; the default is deliberately short so that an unset
 * deployment escalates early rather than silently assuming a long window it
 * was never promised.
 */
function idempotencyWindowSeconds(env) {
  const raw = env?.EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS;
  if (typeof raw !== "string" || !/^\d{1,7}$/.test(raw.trim())) return 0;
  return Number(raw.trim());
}

export function ticketReference(ticketId) {
  return ticketId.replace(/-/g, "").slice(0, 10).toUpperCase().replace(/(.{5})/, "$1-");
}

function ticketView(row, count) {
  return {
    id: row.id,
    reference: ticketReference(row.id),
    ordinal: row.ordinal,
    ofCount: count,
    status: row.status,
    trustDomain: row.trust_domain,
    keyId: row.key_id,
    // The QR payload. Only ever returned to the ticket's owner.
    credential: row.credential,
    payablePence: row.payable_pence,
    pointsApplied: row.points_applied,
    issuedAt: row.issued_at.toISOString(),
    // Staff marked it not valid for entry (017). The customer sees THAT and
    // WHEN; the note is a staff record and is not shown to them.
    entryRevokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    // Stated on every ticket so no client can present it as something else.
    // Only a PRODUCTION-domain ticket is a real ticket; a development one is a
    // test ticket wherever it is shown. (Whether a real ticket may enter NOW is
    // the scanner's decision, not this field's.)
    validForEntry: row.trust_domain === "PRODUCTION" && !row.revoked_at,
    label: ticketLabel(row),
  };
}

function ticketLabel(row) {
  if (row.trust_domain !== "PRODUCTION") return "TEST TICKET — development key, not valid for entry";
  return row.revoked_at ? "Not valid for entry" : "Ticket";
}

/**
 * Whether the door phone could still admit a ticket staff marked not valid for
 * entry. The server record is not the phone's copy (DECISIONS: server-recorded
 * vs scanner-acknowledged), so this asks about the packs the ACTIVE phone may
 * hold: the one it acknowledged, and any newer one prepared for it that it may
 * have downloaded without the acknowledgement arriving. Only a pack the phone
 * has ACKNOWLEDGED that leaves the ticket out clears the warning. Preparing a
 * new pack alone does not.
 *
 * Hiding the customer's code changes nothing here: a screenshot of it scans
 * exactly as the live code does, against whatever pack the phone holds.
 */
async function doorPackFor(client, eventId, ticketId) {
  const { rows } = await client.query(`
    select p.pack_version, d.acknowledged_pack_version as acknowledged,
           p.document->'tickets' @> jsonb_build_array(jsonb_build_object('ticketId', $2::text)) as lists_it
      from ticketing.scanner_packs p
      join ticketing.scanner_devices d
        on d.id = p.device_id and d.status = 'ACTIVE' and d.authority_epoch = p.authority_epoch
     where p.event_id = $1 and p.pack_version >= coalesce(d.acknowledged_pack_version, 0)
     order by p.pack_version`, [eventId, ticketId]);
  const acknowledged = rows[0]?.acknowledged ?? null;
  const listing = rows.filter((r) => r.lists_it).map((r) => r.pack_version);
  if (listing.length > 0) {
    const newest = rows[rows.length - 1];
    const heldBy = acknowledged !== null && listing.includes(acknowledged)
      ? `The door phone's pack v${acknowledged} still lists this ticket`
      : `Door pack v${listing[0]} lists this ticket and may already be on the door phone`;
    const next = !newest.lists_it && newest.pack_version !== acknowledged
      ? `Pack v${newest.pack_version} without it is prepared; the phone must download it (it shows as acknowledged when it has).`
      : "Prepare a new pack and have the phone download it.";
    return { listedInPackVersion: listing[0], phoneAcknowledgedPackVersion: acknowledged,
      message: `${heldBy}, so the phone would still admit it — including from a screenshot of its code. ${next}` };
  }
  return { listedInPackVersion: null, phoneAcknowledgedPackVersion: acknowledged,
    message: acknowledged !== null
      ? `The door phone has acknowledged pack v${acknowledged}, which does not list this ticket.`
      : "No pack for the door phone lists this ticket." };
}

/** Joined wherever a ticket's validity is read. */
const REVOCATION_JOIN = "left join ticketing.ticket_entry_revocations r on r.ticket_id = t.id";
const REVOCATION_COLUMNS = "r.revoked_at, r.revoked_by, r.note as revocation_note";

/** The same ticket as a STAFF screen may see it.
 *
 *  Written out in full, next to `ticketView`, rather than derived from it by
 *  deleting a key: a projection built by subtraction silently regains whatever
 *  a future field adds, and the field this one must never regain is
 *  `credential`. `memberRef` stays — it is the opaque identity-domain reference
 *  the recovery operations already require, and never a name or an address. */
function staffTicketView(row, count) {
  return {
    id: row.id,
    reference: ticketReference(row.id),
    ordinal: row.ordinal,
    ofCount: count,
    status: row.status,
    trustDomain: row.trust_domain,
    keyId: row.key_id,
    memberRef: row.member_ref,
    payablePence: row.payable_pence,
    pointsApplied: row.points_applied,
    issuedAt: row.issued_at.toISOString(),
    entryRevocation: row.revoked_at
      ? { at: row.revoked_at.toISOString(), by: row.revoked_by, note: row.revocation_note,
        ...(row.door_pack ? { doorPack: row.door_pack } : {}) }
      : null,
    validForEntry: row.trust_domain === "PRODUCTION" && !row.revoked_at,
    label: ticketLabel(row),
  };
}

export class TicketsRepository {
  constructor(pool, { signer = null, rewards = null, mailer = null, env = process.env, hooks = {} } = {}) {
    this.pool = pool;
    this.signer = signer;
    this.rewards = rewards;
    this.mailer = mailer;
    this.env = env;
    // TEST SEAM ONLY: `hooks.beforeCommit(client)` runs inside the issuance
    // transaction after every row is written, so a test can kill it there and
    // prove nothing partial survives. Not reachable from configuration.
    this.hooks = hooks;
  }

  get issuerKind() { return this.signer ? this.signer.kind : "none"; }
  /** The one trust domain this instance issues and verifies in. */
  get trustDomain() { return this.signer?.trustDomain ?? "DEVELOPMENT"; }
  get mailerKind() { return this.mailer ? this.mailer.kind : "none"; }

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

  /** Register the signer's PUBLIC key. Idempotent; a different key under the
   *  same id is refused rather than overwritten (and keys are immutable). */
  async registerSigningKey(client = this.pool) {
    if (!this.signer) return null;
    const { signer } = this;
    await client.query(`
      insert into ticketing.ticket_signing_keys (key_id, trust_domain, algorithm, public_key_jwk)
      values ($1, $2, $3, $4) on conflict (key_id) do nothing
    `, [signer.keyId, signer.trustDomain, signer.algorithm, JSON.stringify(signer.publicJwk)]);
    const { rows } = await client.query(
      "select trust_domain, public_key_jwk from ticketing.ticket_signing_keys where key_id = $1", [signer.keyId]);
    const stored = rows[0];
    if (!stored || stored.trust_domain !== signer.trustDomain
        || stored.public_key_jwk.x !== signer.publicJwk.x || stored.public_key_jwk.y !== signer.publicJwk.y) {
      throw new TicketError("A different key is registered under this key id", "signing_key_conflict", 500);
    }
    return signer.keyId;
  }

  async #issued(client, orderId) {
    const { rows } = await client.query(
      "select order_id from ticketing.ticket_issuances where order_id = $1", [orderId]);
    return rows.length > 0;
  }

  /**
   * Issue every ticket for a settled order. Idempotent.
   *
   * Returns { status: "issued" | "already_issued", tickets }.
   * THROWS when the order is not yet issuable, which is what keeps the outbox
   * item queued and retrying instead of guessing.
   */
  async issueForOrder({ orderId, requestId }) {
    // ── 1. Read, without locks, what must be true ───────────────────────────
    const { rows } = await this.pool.query(`
      select o.id, o.event_id, o.member_ref, o.status, o.quantity, o.payable_pence,
             o.points_applied, o.points_hold_ref, o.points_hold_status
        from ticketing.orders o where o.id = $1`, [orderId]);
    const order = rows[0];
    if (!order) throw new TicketError("Order not found", "order_not_found", 404);
    if (await this.#issued(this.pool, orderId)) {
      return { status: "already_issued", tickets: await this.#ticketsFor(this.pool, orderId, order.member_ref) };
    }
    if (order.status !== "PAID") {
      throw new TicketError(`Tickets are issued for PAID orders; this one is ${order.status}`, "order_not_paid");
    }

    const intents = await this.pool.query(`
      select id from ticketing.payment_intents
       where order_id = $1 and status = 'SUCCEEDED' and amount_received_pence = $2
       order by created_at desc limit 1`, [orderId, order.payable_pence]);
    const intent = intents.rows[0];
    if (!intent) {
      throw new TicketError(
        "No verified successful payment for this order's amount. A settlement that was not observed "
        + "from the payment provider does not issue tickets.", "payment_not_verified");
    }

    if (!this.signer) {
      throw new TicketError("No ticket issuer is configured on this instance", "issuer_unavailable", 503);
    }

    // ── 2. Points: ask the ledger, do not infer ─────────────────────────────
    let redemptionRef = null;
    if (order.points_applied > 0) {
      // The row must RECORD the redemption (settlement step 3) before Rewards is
      // even asked; the database guard requires the same.
      if (order.points_hold_status !== "REDEEMED") {
        throw new TicketError(
          `This order's points redemption is not recorded yet (${order.points_hold_status})`, "points_unconfirmed");
      }
      if (!this.rewards || !order.points_hold_ref) {
        throw new TicketError("This order's points redemption cannot be confirmed", "points_unconfirmed");
      }
      const hold = await this.rewards.inspect({
        memberRef: order.member_ref, holdId: order.points_hold_ref, orderRef: orderId });
      if (!hold?.known || hold.status !== "REDEEMED" || hold.holdId !== order.points_hold_ref
          || hold.points !== order.points_applied) {
        throw new TicketError(
          `Rewards does not report this order's points as redeemed (status ${hold?.known ? hold.status : "unknown"})`,
          "points_unconfirmed");
      }
      redemptionRef = hold.holdId;
    }

    // ── 3. Sign, before any transaction ─────────────────────────────────────
    await this.registerSigningKey();
    const lines = await this.pool.query(
      "select ordinal from ticketing.order_lines where order_id = $1 order by ordinal", [orderId]);
    if (lines.rowCount !== order.quantity) {
      throw new TicketError("The order's lines do not match its quantity", "order_lines_mismatch", 500);
    }
    const prepared = lines.rows.map(({ ordinal }) => {
      const id = randomUUID();
      return { id, ordinal, credential: this.signer.sign({ ticketId: id, eventId: order.event_id }) };
    });

    // ── 4. Write it all, once ───────────────────────────────────────────────
    return this.#tx(async (client) => {
      await client.query("select id from ticketing.orders where id = $1 for update", [orderId]);
      const won = await client.query(`
        insert into ticketing.ticket_issuances
          (order_id, payment_intent_id, points_redemption_ref, points_redeemed, trust_domain, key_id, ticket_count)
        values ($1, $2, $3, $4, $5, $6, $7)
        on conflict (order_id) do nothing
        returning order_id
      `, [orderId, intent.id, redemptionRef, order.points_applied, this.signer.trustDomain,
        this.signer.keyId, order.quantity]);
      if (won.rowCount === 0) {
        // Somebody else issued while we were signing. Theirs stands; ours never existed.
        return { status: "already_issued", tickets: await this.#ticketsFor(client, orderId, order.member_ref) };
      }

      for (const t of prepared) {
        await client.query(`
          insert into ticketing.tickets
            (id, order_id, ordinal, event_id, member_ref, trust_domain, key_id, credential)
          values ($1, $2, $3, $4, $5, $6, $7, $8)
        `, [t.id, orderId, t.ordinal, order.event_id, order.member_ref, this.signer.trustDomain,
          this.signer.keyId, t.credential]);
      }
      await client.query(
        "update ticketing.orders set fulfilment_status = 'ISSUED' where id = $1", [orderId]);
      await client.query(`
        insert into ticketing.ticket_deliveries (order_id, channel, status)
        values ($1, 'EMAIL', 'PENDING') on conflict (order_id) do nothing
      `, [orderId]);
      await client.query(`
        insert into ticketing.outbox (kind, order_id, dedupe_key, payload)
        values ('DELIVER_TICKETS', $1, $2, '{}'::jsonb) on conflict (dedupe_key) do nothing
      `, [orderId, `deliver:${orderId}`]);
      await client.query(`
        insert into ticketing.audit_events
          (actor_kind, actor_ref, action, resource_kind, resource_ref, outcome, request_id, safe_payload)
        values ('SYSTEM', 'tickets', 'tickets.issued', 'order', $1, 'AUTHORISED', $2, $3)
      `, [orderId, requestId ?? null, JSON.stringify({
        count: order.quantity, trustDomain: this.signer.trustDomain, keyId: this.signer.keyId,
        pointsConfirmed: order.points_applied > 0,
      })]);

      if (this.hooks.beforeCommit) await this.hooks.beforeCommit(client);
      return { status: "issued", tickets: await this.#ticketsFor(client, orderId, order.member_ref) };
    });
  }

  async #ticketsFor(client, orderId, memberRef) {
    const { rows } = await client.query(`
      select t.*, l.payable_pence, l.points_applied, ${REVOCATION_COLUMNS}
        from ticketing.tickets t
        join ticketing.order_lines l on l.order_id = t.order_id and l.ordinal = t.ordinal
        ${REVOCATION_JOIN}
       where t.order_id = $1 and t.member_ref = $2
       order by t.ordinal`, [orderId, memberRef]);
    return rows.map((row) => ticketView(row, rows.length));
  }

  /** One order's tickets, for its owner only. Not the owner, not issued, or
   *  not existing are all the same 404. */
  async getForOrder(orderId, memberRef) {
    const { rows } = await this.pool.query(`
      select o.id, o.fulfilment_status, i.issued_at, e.id as event_id, e.title, e.starts_at, e.ends_at, e.timezone,
             e.venue_name, e.venue_address, e.venue_city
        from ticketing.orders o
        join ticketing.events e on e.id = o.event_id
        left join ticketing.ticket_issuances i on i.order_id = o.id
       where o.id = $1 and o.member_ref = $2`, [orderId, memberRef]);
    const row = rows[0];
    if (!row) throw new TicketError("Order not found", "order_not_found", 404);
    return this.#orderView(row, await this.#ticketsFor(this.pool, orderId, memberRef));
  }

  /** Every issued order for this member, newest first. */
  async listForMember(memberRef) {
    const { rows } = await this.pool.query(`
      select o.id, o.fulfilment_status, i.issued_at, e.id as event_id, e.title, e.starts_at, e.ends_at, e.timezone,
             e.venue_name, e.venue_address, e.venue_city
        from ticketing.ticket_issuances i
        join ticketing.orders o on o.id = i.order_id
        join ticketing.events e on e.id = o.event_id
       where o.member_ref = $1
       order by i.issued_at desc
       limit 50`, [memberRef]);
    const out = [];
    for (const row of rows) out.push(this.#orderView(row, await this.#ticketsFor(this.pool, row.id, memberRef)));
    return out;
  }

  #orderView(row, tickets) {
    return {
      orderId: row.id,
      fulfilmentStatus: row.fulfilment_status,
      issuedAt: row.issued_at ? row.issued_at.toISOString() : null,
      event: {
        id: row.event_id, title: row.title, startsAt: row.starts_at.toISOString(),
        endsAt: row.ends_at?.toISOString() ?? null, timezone: row.timezone,
        venueName: row.venue_name, venueAddress: row.venue_address, venueCity: row.venue_city,
      },
      tickets,
    };
  }

  /**
   * Staff: the tickets of one order, WITHOUT their credentials.
   *
   * The credential is the QR payload, and anything that can render it can
   * present the ticket at the door. A support screen needs to know that three
   * tickets exist and what their references are; it never needs the bearer
   * token itself, so this is a different projection rather than the owner's
   * view with a caller-supplied flag. `verifyForStaff` remains the only way to
   * examine a credential, and it requires the credential as input — which means
   * holding the ticket, not merely looking one up.
   */
  async listForOrderAsStaff(orderId) {
    const { rows } = await this.pool.query(`
      select t.id, t.event_id, t.ordinal, t.status, t.trust_domain, t.key_id, t.issued_at, t.member_ref,
             l.payable_pence, l.points_applied, ${REVOCATION_COLUMNS}
        from ticketing.tickets t
        join ticketing.order_lines l on l.order_id = t.order_id and l.ordinal = t.ordinal
        ${REVOCATION_JOIN}
       where t.order_id = $1
       order by t.ordinal`, [orderId]);
    await this.#withDoorPacks(rows);
    return rows.map((row) => staffTicketView(row, rows.length));
  }

  /** For each ticket marked not valid for entry, whether a door pack still lists it. */
  async #withDoorPacks(rows) {
    for (const row of rows) {
      if (row.revoked_at) row.door_pack = await doorPackFor(this.pool, row.event_id, row.id);
    }
  }

  /**
   * Staff: mark one ticket NOT VALID FOR ENTRY (017), with a note saying why.
   *
   * The refunded-ticket admission procedure (DECISIONS, 23 Sep 2026). It is
   * deliberately nothing more: no money, no points, no seat, nothing automatic.
   * Idempotent — marking an already-revoked ticket returns the first record
   * unchanged, including its note. There is no reinstatement.
   *
   * The server records it at once; a door phone learns it only from a newer
   * pack, which is what `doorPack` says in the answer.
   */
  async revokeEntry({ ticketId, note, actor, requestId }) {
    const text = typeof note === "string" ? note.trim() : "";
    if (text.length < 3 || text.length > 500) {
      throw new TicketError("A note of 3 to 500 characters is required, saying why this ticket may not enter "
        + "(for example: refunded by email on 23 Sep).", "note_required", 422);
    }
    return this.#tx(async (client) => {
      const { rows: [ticket] } = await client.query(
        "select id, event_id, order_id from ticketing.tickets where id = $1", [ticketId]);
      if (!ticket) throw new TicketError("Ticket not found", "ticket_not_found", 404);
      const inserted = await client.query(`
        insert into ticketing.ticket_entry_revocations (ticket_id, revoked_by, note)
        values ($1, $2, $3) on conflict (ticket_id) do nothing
        returning revoked_at, revoked_by, note`, [ticketId, actor.ref, text]);
      const record = inserted.rows[0] ?? (await client.query(
        "select revoked_at, revoked_by, note from ticketing.ticket_entry_revocations where ticket_id = $1",
        [ticketId])).rows[0];
      if (inserted.rowCount > 0) {
        // The note stays on the revocation row, not in the audit payload.
        await client.query(`
          insert into ticketing.audit_events
            (actor_kind, actor_ref, action, resource_kind, resource_ref, outcome, request_id, safe_payload)
          values ($1, $2, 'ticket.entry_revoked', 'TICKET', $3, 'AUTHORISED', $4, $5::jsonb)`,
        [actor.kind, actor.ref, ticketId, requestId ?? null,
          JSON.stringify({ eventId: ticket.event_id, orderId: ticket.order_id })]);
      }
      return {
        ticketId, reference: ticketReference(ticketId), alreadyRevoked: inserted.rowCount === 0,
        entryRevocation: { at: record.revoked_at.toISOString(), by: record.revoked_by, note: record.note },
        doorPack: await doorPackFor(client, ticket.event_id, ticketId),
      };
    });
  }

  /**
   * Staff: find a ticket by the short reference printed on it.
   *
   * The reference is DERIVED from the ticket id (`ticketReference`) rather than
   * stored, so this is a prefix match on the id with the dashes removed — not a
   * second identifier that could drift from the first. A reference is 10 hex
   * characters, so a prefix can in principle match more than one ticket; every
   * match is returned rather than one being picked, because a support screen
   * silently choosing between two tickets is worse than showing both.
   *
   * Nothing here is a public oracle: the route is staff-only, and the reference
   * must be complete. A shorter fragment is refused rather than enumerated.
   */
  async findByReferenceForStaff(reference) {
    const compact = String(reference ?? "").replace(/-/g, "").trim().toLowerCase();
    if (!/^[0-9a-f]{10}$/.test(compact)) {
      throw new TicketError(
        "A ticket reference is 10 characters, as printed on the ticket (for example ABCDE-12345).",
        "invalid_reference", 422);
    }
    const { rows } = await this.pool.query(`
      select t.id, t.ordinal, t.status, t.trust_domain, t.key_id, t.issued_at, t.member_ref,
             t.order_id, t.event_id, e.title, l.payable_pence, l.points_applied, ${REVOCATION_COLUMNS}
        from ticketing.tickets t
        join ticketing.events e on e.id = t.event_id
        join ticketing.order_lines l on l.order_id = t.order_id and l.ordinal = t.ordinal
        ${REVOCATION_JOIN}
       where replace(t.id::text, '-', '') like $1
       order by t.issued_at desc
       limit 20`, [`${compact}%`]);
    await this.#withDoorPacks(rows);
    return rows.map((row) => ({
      ...staffTicketView(row, rows.length),
      orderId: row.order_id,
      eventId: row.event_id,
      eventTitle: row.title,
    }));
  }

  /**
   * Deliver already-issued tickets. Never issues.
   *
   * THROWS on failure so the outbox retries — after recording the attempt on
   * the delivery row, which is the only row it ever writes.
   */
  async deliver({ orderId }) {
    const { rows } = await this.pool.query(`
      select d.id, d.status, d.first_attempt_at, o.member_ref, o.payable_pence, o.currency,
             c.email as contact_email, c.full_name as contact_name
        from ticketing.ticket_deliveries d
        join ticketing.orders o on o.id = d.order_id
        left join ticketing.order_delivery_contacts c on c.order_id = d.order_id
       where d.order_id = $1`, [orderId]);
    const delivery = rows[0];
    if (!delivery) throw new TicketError("No delivery exists for this order", "delivery_not_found", 404);
    // Every state that means "this message is not being sent again".
    if (SETTLED_DELIVERY.has(delivery.status)) return { status: "already_delivered" };

    try {
      if (!this.mailer) {
        throw new TicketError("No email adapter is configured. A real email provider is not integrated.",
          "mailer_unavailable", 503);
      }
      // NO SESSION IS INVOLVED. The recipient was verified and written at
      // checkout; this runs in a worker, possibly hours later, and reads it.
      if (!delivery.contact_email) {
        throw new TicketError(
          "No delivery contact was recorded for this order, so there is nowhere to send the tickets. "
          + "The tickets themselves are issued and readable in My tickets.",
          "no_delivery_contact", 422);
      }
      const view = await this.getForOrder(orderId, delivery.member_ref);
      if (view.tickets.length === 0) throw new TicketError("No issued tickets to deliver", "not_issued");
      // A production worker with this unset would email every buyer a link to
      // localhost. Refuse instead: the delivery stays PENDING and is retried
      // once the setting exists, and the tickets are already issued.
      const configuredBase = this.env.EVENTS_WEBSITE_BASE_URL?.trim();
      if (!configuredBase && this.env.NODE_ENV === "production") {
        throw new TicketError(
          "EVENTS_WEBSITE_BASE_URL is not set, so the ticket email would link nowhere. Delivery is held.",
          "website_url_missing", 503);
      }
      const base = (configuredBase || "http://localhost:3000").replace(/\/+$/, "");
      const isGuest = delivery.member_ref.startsWith("guest:");
      const facts = {
        order: { id: orderId, payablePence: delivery.payable_pence, currency: delivery.currency },
        event: view.event, tickets: view.tickets, attendeeName: delivery.contact_name,
        isGuest,
        ticketUrl: isGuest ? `${base}/events/${encodeURIComponent(view.event.id)}` : `${base}/app/events/tickets`,
      };
      // Both: `vars` for the website's template registry, the local render for
      // the development capture, which has no templates.
      const message = renderTicketEmail(facts);
      const vars = ticketEmailVars(facts);
      // Stamped BEFORE the call, so a crash between here and the provider still
      // leaves evidence that a message may have gone out. Only on the first
      // attempt: the question is how long ago the earliest possibly-accepted
      // message was sent.
      await this.pool.query(`
        update ticketing.ticket_deliveries
           set first_attempt_at = coalesce(first_attempt_at, now())
         where id = $1`, [delivery.id]);

      const sent = await this.mailer.send({
        orderId, deliveryId: delivery.id, to: delivery.contact_email,
        // STABLE across every retry of this order, so a provider that supports
        // idempotency can recognise a repeat of the same message. What that
        // guarantees is bounded by the provider; see the note on
        // `recordOutcome` below.
        idempotencyKey: `events-ticket:${orderId}`,
        vars,
        ...message,
      });
      return await this.#recordOutcome(delivery.id, sent);
    } catch (error) {
      const certainty = error instanceof MailAttemptError ? error.certainty : "not-sent";
      const message = String(error.message).slice(0, 1000);

      // ── An outcome nobody can state ───────────────────────────────────────
      // The provider may have accepted the message and the answer was lost. A
      // retry is safe only while the provider still recognises the repeat;
      // past that it would be a second email sent on a guess.
      //
      // So past the window this STOPS. It does not resend, and it does not
      // record FAILED — which would claim the customer got nothing, when they
      // may well have got their tickets. It records UNKNOWN, with the reason,
      // and the attention queue puts it in front of a person.
      if (certainty === "unknown") {
        const window = idempotencyWindowSeconds(this.env);
        const firstAttempt = delivery.first_attempt_at
          ? new Date(delivery.first_attempt_at).getTime()
          : Date.now();
        const beyondWindow = Date.now() - firstAttempt >= window * 1000;
        if (beyondWindow) {
          await this.pool.query(`
            update ticketing.ticket_deliveries
               set status = 'UNKNOWN', attempts = attempts + 1, adapter = $3,
                   last_error = $2, updated_at = now()
             where id = $1 and status = 'PENDING'`,
          [delivery.id, `Outcome unresolved and past the provider idempotency window: ${message}`,
            this.mailer?.kind ?? null]);
          // Returned, not thrown: the outbox must stop retrying this.
          return { status: "unknown", adapter: this.mailer?.kind ?? null };
        }
      }

      await this.pool.query(`
        update ticketing.ticket_deliveries
           set attempts = attempts + 1, last_error = $2, adapter = $3, updated_at = now()
         where id = $1 and status <> ALL ($4)
      `, [delivery.id, message, this.mailer?.kind ?? null, [...SETTLED_DELIVERY]]);
      throw error;
    }
  }

  /**
   * Record what actually happened, in the adapter's own words.
   *
   * Three different claims, never collapsed into one:
   *   CAPTURED    a file was written. NOTHING was sent to anybody.
   *   ACCEPTED    a provider took the message and returned an id. Acceptance
   *               is not arrival — it is the provider agreeing to try.
   *   SUPPRESSED  the provider refused to send to this address because it has
   *               bounced or complained before. Not an error, and never
   *               bypassed: see the note in the website route.
   *
   * DELIVERED is reachable in the schema and is NOT set here, because this
   * service never hears from the provider again. It would be set by a delivery
   * webhook, which is not built; claiming it on acceptance would be the exact
   * overstatement the status vocabulary exists to prevent.
   */
  async #recordOutcome(deliveryId, sent) {
    const outcome = sent?.outcome ?? "captured";
    const adapter = this.mailer.kind;
    if (outcome === "suppressed") {
      await this.pool.query(`
        update ticketing.ticket_deliveries
           set status = 'SUPPRESSED', adapter = $2, attempts = attempts + 1,
               last_error = $3, updated_at = now()
         where id = $1 and status = 'PENDING'`,
      [deliveryId, adapter, "The provider suppresses this address (previous bounce or complaint)."]);
      return { status: "suppressed", adapter };
    }
    if (outcome === "accepted") {
      await this.pool.query(`
        update ticketing.ticket_deliveries
           set status = 'ACCEPTED', adapter = $2, provider_message_id = $3,
               accepted_at = now(), attempts = attempts + 1, last_error = null, updated_at = now()
         where id = $1 and status = 'PENDING'`,
      [deliveryId, adapter, String(sent.providerMessageId).slice(0, 200)]);
      return { status: "accepted", adapter, providerMessageId: sent.providerMessageId };
    }
    await this.pool.query(`
      update ticketing.ticket_deliveries
         set status = 'CAPTURED', adapter = $2, captured_ref = $3, attempts = attempts + 1,
             last_error = null, updated_at = now()
       where id = $1 and status = 'PENDING'`,
    [deliveryId, adapter, String(sent?.ref ?? "captured").slice(0, 500)]);
    return { status: "delivered", adapter };
  }

  /** Delivery gave up. Recorded as FAILED; the tickets are untouched. */
  async markDeliveryAbandoned(orderId) {
    await this.pool.query(`
      update ticketing.ticket_deliveries set status = 'FAILED', updated_at = now()
       where order_id = $1 and status = 'PENDING'`, [orderId]);
  }

  /** Public verification keys for ONE trust domain. The future scanner's key set. */
  async verificationKeys(trustDomain = this.trustDomain) {
    const { rows } = await this.pool.query(`
      select key_id, trust_domain, algorithm, public_key_jwk, created_at
        from ticketing.ticket_signing_keys where trust_domain = $1 order by created_at`, [trustDomain]);
    return rows.map((r) => ({
      keyId: r.key_id, trustDomain: r.trust_domain, algorithm: r.algorithm,
      publicJwk: r.public_key_jwk, createdAt: r.created_at.toISOString(),
    }));
  }

  /**
   * Check a credential's signature and event, for staff.
   *
   * NOT ADMISSION. It says nothing about whether the ticket has been used or
   * may enter; the scanner that would decide that does not exist.
   */
  async verifyForStaff({ credential, eventId, trustDomain = this.trustDomain }) {
    const keys = new Map((await this.verificationKeys(trustDomain)).map((k) => [k.keyId, k]));
    const result = verifyCredential(credential, { trustDomain, keys, expectedEventId: eventId });
    // A genuine signature on a ticket staff marked not valid for entry.
    const revocation = result.ok && result.ticketId ? (await this.pool.query(
      "select revoked_at, note from ticketing.ticket_entry_revocations where ticket_id = $1", [result.ticketId])).rows[0] : null;
    return {
      ...result,
      entryRevocation: revocation ? { at: revocation.revoked_at.toISOString(), note: revocation.note } : null,
      verifierTrustDomain: trustDomain,
      admission: "NOT DECIDED. A valid signature is not admission; the scanner is not implemented.",
    };
  }
}
