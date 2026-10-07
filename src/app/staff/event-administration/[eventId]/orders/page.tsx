// Orders and tickets for one event — a READ, and only a read.
//
// This screen answers two questions a person actually has: "who is holding the
// allocation I am about to change" and "a customer is on the phone with
// reference ABCDE-12345". Its two writes are deliberately narrow: marking a
// ticket NOT VALID FOR ENTRY after a manual refund, and safely abandoning an
// UNPAID Stripe checkout. The latter is one server-side operation which first
// proves every provider intent cancelled and only then releases points and
// inventory. It is not a paid-order cancellation or refund control.
//
// ── WHAT IS SHOWN, AND WHAT IS NOT ─────────────────────────────────────────
// The member reference is an OPAQUE identifier from the identity domain — the
// schema forbids it from being a name, an email or a balance, and nothing here
// resolves it to a person. The ticket CREDENTIAL — the QR payload, which is a
// bearer capability — is never returned to a staff screen at all; the service
// uses a different projection for staff for exactly that reason.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Search } from "lucide-react";
import { formatPence } from "@/lib/events/preview-fixtures";
import { readAdministration } from "@/lib/events/administration/read-state";
import {
  AdministrationError, findTicketsByReference, getEvent, getOrder, listEventOrders,
  type StaffEvent, type StaffOrderSummary, type StaffTicket,
} from "@/lib/events/administration/server";
import { AdminForm } from "@/components/events/staff/AdminForm";
import { abandonCheckoutAction, revokeTicketEntryAction } from "../../actions";

export const metadata: Metadata = { title: "Orders and tickets" };
export const dynamic = "force-dynamic";

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB") : "—");

/** An order's status in the words a person would use, with the fulfilment and
 *  points state kept visible rather than folded in — "paid" and "has its
 *  tickets" are different facts, and the gap between them is exactly when
 *  somebody rings up. */
function statusNote(order: StaffOrderSummary): string {
  if (order.status === "PAID") {
    return order.fulfilmentStatus === "ISSUED"
      ? "Paid, tickets issued."
      : "Paid. Tickets are still being issued.";
  }
  if (order.status === "RELEASED") return "Released. The tickets went back to the allocation.";
  if (order.status === "REFUNDED") return "Recorded as refunded. Check the individual tickets’ entry status separately.";
  if (order.overdue) return "Past its checkout window and still holding tickets. A payment may still complete.";
  return "In checkout. Holding tickets until it is paid or released.";
}

function TicketRows({ tickets, eventId }: { tickets: readonly StaffTicket[]; eventId?: string }) {
  if (tickets.length === 0) return <p className="ev-note">No tickets issued yet.</p>;
  return (
    <table className="ev-admin__table">
      <thead>
        <tr><th>Reference</th><th>Ticket</th><th>Status</th><th>Issued</th><th>Valid for entry</th></tr>
      </thead>
      <tbody>
        {tickets.map((ticket) => (
          <tr key={ticket.id} data-testid={`ticket-${ticket.reference}`}>
            <td><code>{ticket.reference}</code></td>
            <td>{ticket.ordinal} of {ticket.ofCount}</td>
            <td>{ticket.status}</td>
            <td>{time(ticket.issuedAt)}</td>
            {/* Never softened. A development ticket is not a ticket. */}
            <td>
              {ticket.validForEntry ? "Yes" : `No — ${ticket.label}`}
              {ticket.entryRevocation ? (
                <span className="ev-note" data-testid={`revoked-${ticket.reference}`}>
                  {" "}Marked by {ticket.entryRevocation.by} on {time(ticket.entryRevocation.at)}: {ticket.entryRevocation.note}
                  {ticket.entryRevocation.doorPack ? (
                    <b data-testid={`door-pack-${ticket.reference}`}> {ticket.entryRevocation.doorPack.message}</b>
                  ) : null}
                </span>
              ) : null}
              {eventId && !ticket.entryRevocation ? (
                <AdminForm action={revokeTicketEntryAction} submitLabel="Mark not valid for entry"
                  pendingLabel="Recording…" tone="ghost" testId={`revoke-${ticket.reference}`}
                  confirm="The door phone stops admitting this ticket only once it has downloaded a new pack; until then it would still admit it, even from a screenshot. This cannot be undone, and it does not refund anything.">
                  <input type="hidden" name="eventId" value={eventId} />
                  <input type="hidden" name="ticketId" value={ticket.id} />
                  <label className="ev-field__label" htmlFor={`note-${ticket.id}`}>Why (for example: refunded by email on 23 Sep)</label>
                  <input className="ev-admin__input" id={`note-${ticket.id}`} name="note" type="text"
                    minLength={3} maxLength={500} required />
                </AdminForm>
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function EventOrdersPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ order?: string; reference?: string }>;
}) {
  const { eventId } = await params;
  const { order: orderId, reference } = await searchParams;

  let event: StaffEvent;
  try {
    event = await getEvent(eventId);
  } catch (error) {
    if (error instanceof AdministrationError && error.status === 404) notFound();
    throw error;
  }

  const { data: orders, problem: ordersProblem } = await readAdministration(() => listEventOrders(eventId), "Orders");

  // A ticket reference search. The service requires a COMPLETE reference and
  // refuses a fragment, so this cannot be used to walk the ticket table.
  let found: StaffTicket[] | null = null;
  let searchProblem: string | null = null;
  if (reference) {
    try {
      found = await findTicketsByReference(reference);
    } catch (error) {
      found = [];
      searchProblem = error instanceof AdministrationError
        ? error.message : "That reference could not be looked up.";
    }
  }

  const { data: selected, problem: selectedProblem } = orderId
    ? await readAdministration(() => getOrder(orderId), "Order")
    : { data: null, problem: null };

  return (
    <main className="ev-admin__main">
      <p className="ev-back">
        <Link href={`/staff/event-administration/${event.id}`}>← {event.title}</Link>
      </p>

      <div className="ev-head">
        <span>{event.title}</span>
        <h1>Orders and tickets</h1>
        <p>
          {event.committed} sold and {event.held} held, out of an allocation of{" "}
          {event.allocation}.
        </p>
      </div>

      {/* Find one ticket ─────────────────────────────────────────────────── */}
      <section className="ev-panel" aria-labelledby="h-find">
        <h2 id="h-find">Find a ticket</h2>
        <form className="ev-admin__search" action={`/staff/event-administration/${event.id}/orders`}>
          <div className="ev-field">
            <label className="ev-field__label" htmlFor="reference">
              Ticket reference, as printed on the ticket
            </label>
            <input className="ev-admin__input" id="reference" name="reference" type="text"
              placeholder="ABCDE-12345" defaultValue={reference ?? ""} />
          </div>
          <button className="ev-cta" type="submit">
            <Search size={16} aria-hidden /> Find
          </button>
        </form>
        <p className="ev-note">
          The whole reference is needed. A partial one is refused rather than searched.
        </p>

        {searchProblem ? (
          <p className="ev-note ev-note--error" data-testid="search-problem">{searchProblem}</p>
        ) : null}
        {found && !searchProblem ? (
          found.length === 0 ? (
            <p data-testid="search-empty">No ticket has that reference.</p>
          ) : (
            <>
              <TicketRows tickets={found} />
              <p className="ev-note">
                {found.map((ticket) => (
                  <Link key={ticket.id}
                    href={`/staff/event-administration/${ticket.eventId ?? event.id}/orders?order=${ticket.orderId}`}>
                    Open the order for {ticket.reference}
                  </Link>
                ))}
              </p>
            </>
          )
        ) : null}
      </section>

      {/* One order ───────────────────────────────────────────────────────── */}
      {orderId ? (
        <section className="ev-panel" aria-labelledby="h-order" data-testid="order-detail">
          <h2 id="h-order">Order</h2>
          {!selected ? (
            <p className="ev-note ev-note--error" role="alert">{selectedProblem ?? "That order could not be found."}</p>
          ) : selected.order.eventId !== eventId ? (
            <p className="ev-note" role="status">This order belongs to another event. <Link href={`/staff/event-administration/${encodeURIComponent(selected.order.eventId)}/orders?order=${encodeURIComponent(selected.order.id)}`}>Open the order under its event</Link>.</p>
          ) : (
            <>
              <dl className="ev-facts">
                <div><dt>Order</dt><dd><code>{selected.order.id}</code></dd></div>
                <div><dt>Status</dt><dd>{selected.order.status}</dd></div>
                <div><dt>Tickets</dt><dd>{selected.order.quantity}</dd></div>
                <div><dt>Paid</dt><dd>{formatPence(selected.order.payablePence)}</dd></div>
                <div><dt>Points applied</dt><dd>{selected.order.pointsApplied}</dd></div>
                <div>
                  <dt>Customer reference</dt>
                  <dd><code>{selected.order.memberRef}</code></dd>
                </div>
              </dl>
              <p className="ev-note">{statusNote(selected.order)}</p>
              {(selected.order.status === "RESERVED" || selected.order.status === "PENDING_PAYMENT") ? (
                <section className="ev-admin__danger" aria-labelledby="h-abandon-checkout">
                  <h3 id="h-abandon-checkout">Abandoned checkout</h3>
                  <p className="ev-note">
                    Use this only when the customer left an unpaid Stripe checkout. Accqui will ask Stripe to cancel
                    every payment, read each one back, release held points, and return the tickets only after both
                    providers confirm. An uncertain result keeps everything held.
                  </p>
                  <AdminForm action={abandonCheckoutAction} submitLabel="Abandon checkout safely"
                    pendingLabel="Checking Stripe and Rewards…" tone="ghost" testId="abandon-checkout"
                    confirm="I confirm this is an unpaid abandoned checkout. If Stripe or Rewards is uncertain, no tickets or points will be released.">
                    <input type="hidden" name="eventId" value={event.id} />
                    <input type="hidden" name="orderId" value={selected.order.id} />
                  </AdminForm>
                </section>
              ) : null}
              <h3>Per-ticket amounts</h3>
              <table className="ev-admin__table">
                <thead>
                  <tr><th>#</th><th>Regular</th><th>Floor</th><th>Points</th><th>Discount</th><th>Paid</th></tr>
                </thead>
                <tbody>
                  {selected.order.lines.map((line) => (
                    <tr key={line.ordinal}>
                      <td>{line.ordinal}</td>
                      <td>{formatPence(line.regularPence)}</td>
                      <td>{formatPence(line.minimumPence)}</td>
                      <td>{line.pointsApplied}</td>
                      <td>{formatPence(line.discountPence)}</td>
                      <td>{formatPence(line.payablePence)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h3>Tickets</h3>
              <TicketRows tickets={selected.tickets} eventId={event.id} />
            </>
          )}
        </section>
      ) : null}

      {/* Every order ─────────────────────────────────────────────────────── */}
      <section className="ev-panel" aria-labelledby="h-orders">
        <h2 id="h-orders">Every order for this event</h2>
        {ordersProblem ? <p className="ev-note ev-note--error" role="alert">{ordersProblem}</p> : !orders || orders.length === 0 ? (
          <p data-testid="no-orders">Nobody has booked yet.</p>
        ) : (
          <table className="ev-admin__table" data-testid="orders">
            <thead>
              <tr>
                <th>Placed</th><th>Status</th><th>Tickets</th><th>Paid</th>
                <th>Points</th><th>Customer</th><th />
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id} data-testid={`order-${order.id}`}>
                  <td>{time(order.createdAt)}</td>
                  <td>
                    {order.status}
                    {order.overdue ? <> · <b>overdue</b></> : null}
                  </td>
                  <td>{order.quantity}{order.ticketCount ? ` (${order.ticketCount} issued)` : ""}</td>
                  <td>{formatPence(order.payablePence)}</td>
                  <td>{order.pointsApplied}</td>
                  <td><code>{order.memberRef}</code></td>
                  <td>
                    <Link href={`/staff/event-administration/${event.id}/orders?order=${order.id}`}>
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="ev-note">
          Paid-order refunds and cancellations are not available here. For a refund or cancellation request, email{" "}
          <a href="mailto:support@accqui.com">support@accqui.com</a>.
        </p>
      </section>
    </main>
  );
}
