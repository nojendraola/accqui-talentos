// Order confirmation.
//
// ── THE MOST IMPORTANT THING ON THIS PAGE IS WHAT IT DOES NOT DO ────────────
// Reaching this URL issues nothing: the browser can be pointed at any address.
// Tickets are issued once, server-side, by the booking service's outbox, only
// after the payment was observed from the provider and any points redemption is
// confirmed by Rewards. This page READS `fulfilmentStatus` from the order in the
// database and says "preparing" until it is ISSUED.
//
// Without an order id (the sample journey on fixtures) it is a drawing of the
// end state: no order exists, no payment was taken and no email was sent.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Mail, Ticket } from "lucide-react";
import { groupTicketLines, quoteTickets } from "@/lib/events/pricing";
import {
  formatEventTime,
  formatPence,
  formatPoints,
  purchasableQuantity,
} from "@/lib/events/preview-fixtures";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { memberPointsBalance } from "@/lib/events/reservations";
import { findReservation, orderPageEvent } from "@/lib/events/reservations";
import { orderTickets } from "@/lib/events/tickets";
import { isLiveTicketing } from "@/lib/events/live-ticketing";
import { RefundContact } from "@/components/events/RefundContact";

export const metadata: Metadata = { title: "Order confirmation" };

type Props = {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ quantity?: string; points?: string; order?: string }>;
};

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

export default async function ConfirmationPage({ params, searchParams }: Props) {
  const { eventId } = await params;
  const query = await searchParams;
  const catalogueEvent = await findCatalogueEvent(eventId);

  // A REAL reservation, when one was made. Its figures come from the row in
  // PostgreSQL, not from the URL — so a hand-edited quantity cannot change what
  // this page reports, and what is shown is what was actually written.
  const reservation = query.order ? await findReservation(query.order) : undefined;
  // An order was NAMED and the service did not return it: it belongs to somebody
  // else, or it does not exist. Either way this is not the reader's order, and
  // drawing the sample confirmation here would show a stranger a fabricated
  // "you're going" for an order they cannot see. Ownership is enforced by the
  // service; this is the page not papering over the refusal.
  if (query.order && !reservation) notFound();
  if (reservation && reservation.eventId !== eventId) notFound();
  // After sales close (or a cancellation) the event leaves the catalogue; a
  // customer returning from payment still sees their order, described from it.
  const event = orderPageEvent(catalogueEvent, reservation);
  if (!event) notFound();

  const issued = reservation?.fulfilmentStatus === "ISSUED" ? await orderTickets(reservation.id) : undefined;
  const issuedCount = issued?.tickets.length ?? 0;
  // Test wording unless this is the live site AND no issued ticket says, in its
  // own trust domain, that it is anything other than PRODUCTION.
  const testTickets = !isLiveTicketing()
    || (issued?.tickets.some((ticket) => ticket.trustDomain !== "PRODUCTION") ?? false);
  const balance = await memberPointsBalance();

  // A REAL order is drawn ONLY from its stored, frozen figures — lines and
  // totals exactly as the booking service wrote them. Nothing is re-quoted:
  // measured on a Mac (16 Sep 2026), re-quoting a paid 800-point order against
  // the 470 points left after its own redemption showed "470 points, £21.65" for
  // an order that charged £20.00. The event's current price is ignored too.
  //
  // Without an order (sample mode only) the page draws the sample basket from
  // the URL, against the labelled sample balance.
  let unitPence: number;
  let quote: {
    quantity: number;
    regularTotalPence: number;
    discountTotalPence: number;
    appliedPoints: number;
    cashTotalPence: number;
    lines: readonly { ordinal: number; cashPence: number; discountPence: number; appliedPoints: number }[];
  };
  if (reservation) {
    unitPence = reservation.regularPence;
    quote = {
      quantity: reservation.quantity,
      regularTotalPence: reservation.regularPence * reservation.quantity,
      discountTotalPence: reservation.discountPence,
      appliedPoints: reservation.pointsApplied,
      cashTotalPence: reservation.payablePence,
      lines: reservation.lines.map((line) => ({
        ordinal: line.ordinal,
        cashPence: line.payablePence,
        discountPence: line.discountPence,
        appliedPoints: line.pointsApplied,
      })),
    };
  } else {
    // Sample mode only: priced from the published event, which must exist.
    if (!catalogueEvent) notFound();
    unitPence = catalogueEvent.regularPence;
    const sampleAvailable = balance.mode === "sample" ? balance.available : 0;
    const outcome = quoteTickets({
      quantity: clampInt(query.quantity, 1, 1, Math.max(purchasableQuantity(catalogueEvent), 1)),
      regularPence: catalogueEvent.regularPence,
      minimumPence: catalogueEvent.minimumPence,
      requestedPoints: clampInt(query.points, 0, 0, sampleAvailable),
      availablePoints: sampleAvailable,
    });
    if (!outcome.ok) notFound();
    quote = outcome.quote;
  }
  const quantity = quote.quantity;

  return (
    <>
      <div className="ev-banner ev-banner--ok" role="status">
        <CheckCircle2 size={18} aria-hidden />
        {reservation && reservation.status === "PAID" && reservation.fulfilmentStatus === "ISSUED" && !testTickets ? (
          <div>
            <b>Payment received. Your tickets are issued.</b> The server issued them
            after confirming the payment{reservation.pointsApplied > 0 ? " and the points redemption" : ""}.
            This page reads that from the database; arriving here did not create them.
          </div>
        ) : reservation && reservation.status === "PAID" && reservation.fulfilmentStatus === "ISSUED" ? (
          <div>
            <b>Payment received. Your test tickets are issued.</b> The server issued them
            after confirming the payment{reservation.pointsApplied > 0 ? " and the points redemption" : ""}.
            This page reads that from the database; arriving here did not create them. They
            are signed with a development key and are <b>not valid for entry</b>.
          </div>
        ) : reservation && (reservation.status === "PAID" || reservation.status === "REFUNDED") ? (
          <div>
            <b>Payment received. Your tickets are not issued yet.</b> This state is read
            from the order in the database, never from the fact that your browser landed
            on this page — arriving at a success URL must never be what creates a ticket.
            Tickets are issued by the server once it has confirmed the payment and any
            points redemption; if issuance is not enabled on this instance, the order
            stays in <b>preparing</b>.
          </div>
        ) : reservation && reservation.status === "PENDING_PAYMENT" ? (
          <div>
            <b>Your payment is still being confirmed.</b> Your tickets are held and nothing
            has been lost. We confirm orders from the payment provider directly, server to
            server, so this page may say this for a moment after you pay.
          </div>
        ) : reservation && isLiveTicketing() ? (
          <div>
            <b>Tickets reserved.</b> Your {reservation.quantity === 1 ? "ticket is" : "tickets are"} held
            for you while you pay. Nothing has been charged yet.
          </div>
        ) : reservation ? (
          <div>
            <b>Tickets reserved.</b> This is a real row in PostgreSQL, holding{" "}
            {reservation.quantity} {reservation.quantity === 1 ? "ticket" : "tickets"}{" "}
            of Accqui&rsquo;s allocation, with its per-ticket prices frozen. It is{" "}
            <b>not paid</b>: no payment was taken and no ticket was issued. The points
            are only held, not spent —{" "}
            {balance.mode === "live" && balance.source === "rewards-service"
              ? "by the local Rewards service, in its development database."
              : "by the development Rewards adapter, not in the Accqui Rewards ledger."}
          </div>
        ) : (
          <div>
            <b>Sample order confirmed.</b> This is a demonstration. No payment was taken,
            no Accqui Points were spent, and no email was sent.
          </div>
        )}
      </div>

      <div className="ev-head">
        <span>
          {reservation
            ? `Order ${reservation.id.slice(0, 8)} · ${reservation.status}`
              + (reservation.status === "PAID"
                ? ` · tickets ${(reservation.fulfilmentStatus ?? "PENDING").toLowerCase()}`
                : " · holds until "
                  + new Date(reservation.reservationExpiresAt).toISOString().slice(11, 16) + " UTC")
            : "Sample order ACQ-DEMO-0001"}
        </span>
        <h1>
          {event.status === "CANCELLED" ? <>Your order for {event.title}</> : <>You&rsquo;re going to {event.title}</>}
        </h1>
        <p>
          {quantity} {quantity === 1 ? "ticket" : "tickets"} ·{" "}
          {formatEventTime(event.startsAt)} · {event.venueName}, {event.city}
        </p>
        {/* A fact, not a promise: the approved refund wording is below. */}
        {event.status === "CANCELLED" ? <p data-testid="event-cancelled"><b>This event has been cancelled.</b></p> : null}
      </div>

      <div className="ev-detail">
        <div className="ev-detail__main">
          <section className="ev-panel">
            <h2>{reservation ? "What you will pay" : "What you paid"}</h2>
            <div className="ev-summary" style={{ borderTop: 0, paddingTop: 0 }}>
              <div className="ev-summary__row">
                <span>
                  {quantity} × {formatPence(unitPence)}
                </span>
                <span>{formatPence(quote.regularTotalPence)}</span>
              </div>
              {quote.discountTotalPence > 0 ? (
                <div className="ev-summary__row ev-summary__row--discount">
                  <span>Accqui Points ({formatPoints(quote.appliedPoints)})</span>
                  <span>− {formatPence(quote.discountTotalPence)}</span>
                </div>
              ) : null}
              <div className="ev-summary__row ev-summary__row--fee">
                <span>Booking fee</span>
                <span>None</span>
              </div>
              <div className="ev-summary__total">
                <span>{reservation ? "To pay" : "Paid"}</span>
                <strong>{formatPence(quote.cashTotalPence)}</strong>
              </div>
            </div>
          </section>

          {reservation && reservation.status === "PAID" && reservation.fulfilmentStatus === "ISSUED" && !testTickets ? (
            <section className="ev-panel">
              <h2>Your tickets</h2>
              <p>
                {issuedCount} {issuedCount === 1 ? "ticket was" : "tickets were"} issued
                by the server after it confirmed your payment
                {reservation.pointsApplied > 0 ? " and your points redemption" : ""}.
              </p>
              <Link className="ev-cta" href="/app/events/tickets">
                <Ticket size={17} aria-hidden /> Open My tickets
              </Link>
            </section>
          ) : reservation && reservation.status === "PAID" && reservation.fulfilmentStatus === "ISSUED" ? (
            <section className="ev-panel">
              <h2>Your tickets</h2>
              <p>
                {issuedCount} {issuedCount === 1 ? "test ticket was" : "test tickets were"} issued
                by the server after it confirmed your payment
                {reservation.pointsApplied > 0 ? " and your points redemption" : ""}. They are
                signed with a development key and are not valid for entry.
              </p>
              <Link className="ev-cta" href="/app/events/tickets">
                <Ticket size={17} aria-hidden /> Open My tickets
              </Link>
            </section>
          ) : reservation && reservation.status === "PAID" ? (
            <section className="ev-panel">
              <h2>Your tickets</h2>
              <div className="ev-banner ev-banner--closed" style={{ marginBottom: 0 }}>
                <Ticket size={17} aria-hidden />
                <div>
                  <b>Preparing your tickets.</b> Nothing is shown yet because nothing has
                  been issued. Tickets are created once, on the server, after it has
                  confirmed the payment and any points redemption — never because this
                  page was opened. Refresh in a moment, or check My tickets.
                </div>
              </div>
            </section>
          ) : (
          <section className="ev-panel">
            <h2>Your tickets</h2>
            <p>
              Each person needs their own ticket. They are grouped under this order and
              are always available in My tickets — you do not need the email to get in.
            </p>
            <Link className="ev-cta" href="/app/events/tickets">
              <Ticket size={17} aria-hidden /> Open My tickets
            </Link>
          </section>
          )}

          <section className="ev-panel">
            <h2>Email</h2>
            <div className="ev-banner ev-banner--closed" style={{ marginBottom: 0 }}>
              <Mail size={17} aria-hidden />
              <div>
                <b>No email was sent.</b> This development build does not send email: a
                confirmation is <b>captured to a local file</b> for preview once tickets are
                issued, and no email provider is integrated. If delivery fails the tickets
                still stand in My tickets — the same tickets are re-sent, never new ones.
              </div>
            </div>
          </section>
        </div>

        <aside className="ev-booking">
          <h2 style={{ margin: "0 0 10px", fontSize: "1rem" }}>Order</h2>
          <ul className="ev-lines" style={{ marginTop: 0 }}>
            {groupTicketLines(quote.lines).map((group) => (
              <li key={group.firstOrdinal}>
                <span>
                  {group.count === 1 ? `Ticket ${group.firstOrdinal}` : `Tickets ${group.firstOrdinal}–${group.lastOrdinal}`}
                </span>
                <span>
                  <b>{formatPence(group.cashPence)}</b>{" "}
                  {group.appliedPoints > 0 ? <em>+ {formatPoints(group.appliedPoints)} pts</em> : null}
                  {group.count > 1 ? " each" : null}
                </span>
              </li>
            ))}
          </ul>
          <p className="ev-note" style={{ marginTop: 12 }}>
            These per-ticket amounts are frozen at purchase and never recalculated afterwards.
          </p>
          <RefundContact />
        </aside>
      </div>
    </>
  );
}
