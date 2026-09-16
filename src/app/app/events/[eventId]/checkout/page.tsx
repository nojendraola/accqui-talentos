// Checkout summary — the complete total, before anything is charged.
//
// ── WHY THE PRICE IS RECOMPUTED HERE ────────────────────────────────────────
// The quantity and points arrive in the URL, which a customer can edit. This page
// does not trust them: it re-reads the event's own price and floor and re-runs
// `quoteTickets()` from scratch. A hand-edited `points=999999` therefore produces
// the correctly capped quote, not the total someone typed.
//
// That is a preview of the real rule, not a substitute for it. On the real system
// this recomputation happens on the server, against a balance read from the
// authoritative Rewards ledger and an allocation locked inside the reserving SQL
// transaction — and the customer must accept the server's figures before cash is
// collected. Here there is no server, no ledger and no reservation.
//
// NOTHING IS CHARGED. The pay button goes to a sample confirmation page. There is
// no Stripe Payment Element, no PaymentIntent, no points debit and no email.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Info, Lock, ShieldCheck } from "lucide-react";
import { quoteTickets } from "@/lib/events/pricing";
import {
  formatEventTime,
  formatPence,
  formatPoints,
  isOnSale,
  purchasableLimit,
  PREVIEW_AVAILABLE_POINTS,
} from "@/lib/events/preview-fixtures";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { memberPointsBalance } from "@/lib/events/reservations";
import { newIdempotencyKey, reservationsEnabled } from "@/lib/events/reservations";
import { reserveAction } from "./actions";

export const metadata: Metadata = { title: "Checkout" };

type Props = {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{
    quantity?: string; points?: string; refused?: string; reason?: string;
  }>;
};

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

export default async function CheckoutPage({ params, searchParams }: Props) {
  const { eventId } = await params;
  const query = await searchParams;
  const event = await findCatalogueEvent(eventId);
  if (!event) notFound();

  const limit = purchasableLimit(event);
  const quantity = clampInt(query.quantity, 1, 1, Math.max(limit, 1));
  const requestedPoints = clampInt(query.points, 0, 0, PREVIEW_AVAILABLE_POINTS);

  const balance = await memberPointsBalance();
  const availablePoints = balance?.spendable ?? PREVIEW_AVAILABLE_POINTS;

  const outcome = quoteTickets({
    quantity,
    regularPence: event.regularPence,
    minimumPence: event.minimumPence,
    requestedPoints,
    availablePoints,
  });

  if (!isOnSale(event) || !outcome.ok) {
    return (
      <div className="ev-state ev-state--error">
        <Info size={30} aria-hidden />
        <h2>These tickets are no longer available</h2>
        <p>
          This event stopped selling while you were choosing. Nothing has been charged
          and no points have been spent.
        </p>
        <Link className="ev-cta" href="/app/events">
          Back to events
        </Link>
      </div>
    );
  }

  const quote = outcome.quote;
  const confirmHref =
    `/app/events/${event.id}/confirmation` +
    `?quantity=${quote.quantity}&points=${quote.appliedPoints}`;

  // Two different buttons for two genuinely different things. With the booking
  // service configured, confirming writes a real row to PostgreSQL and holds
  // real inventory; on fixtures it navigates to a drawing. Labelling them the
  // same would be the one lie this whole preview is built to avoid.
  const canReserve = reservationsEnabled();
  const idempotencyKey = newIdempotencyKey();
  const refusal = query.refused
    ? { code: query.refused, message: query.reason ?? "This reservation could not be made." }
    : null;

  return (
    <>
      <Link className="ev-back" href={`/app/events/${event.id}?quantity=${quantity}&points=${requestedPoints}`}>
        <ArrowLeft size={16} aria-hidden /> Back to event
      </Link>

      <div className="ev-head" style={{ marginTop: 12 }}>
        <span>Step 2 of 2</span>
        <h1>Check your order</h1>
        <p>Nothing is charged until you confirm. There is no booking fee.</p>
      </div>

      <div className="ev-detail">
        <div className="ev-detail__main">
          <section className="ev-panel">
            <h2>{event.title}</h2>
            <p>
              {formatEventTime(event.startsAt)}
              <br />
              {event.venueName}, {event.venueAddress}, {event.city}
            </p>
          </section>

          <section className="ev-panel">
            <h2>Your tickets</h2>
            <ul className="ev-lines" style={{ marginTop: 0 }}>
              {quote.lines.map((line) => (
                <li key={line.ordinal}>
                  <span>
                    Ticket {line.ordinal} of {quote.quantity}
                  </span>
                  <span>
                    <b>{formatPence(line.cashPence)}</b>{" "}
                    {line.appliedPoints > 0 ? (
                      <em>
                        {formatPence(line.discountPence)} off · {formatPoints(line.appliedPoints)} pts
                      </em>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
            <p className="ev-note">
              Each ticket keeps its own cash and points amount. If a ticket is ever
              refunded, that is the exact amount returned — the discount is not
              re-divided after the fact.
            </p>
          </section>

          <section className="ev-panel">
            <h2>Payment</h2>
            <div className="ev-banner ev-banner--closed" style={{ marginBottom: 0 }}>
              <Lock size={17} aria-hidden />
              {canReserve ? (
                <div>
                  <b>You pay on the next step.</b> The amount is created on the server from
                  this order, and card details go directly into Stripe&rsquo;s own fields —
                  Accqui never sees or stores a card number. Reserving below holds the
                  tickets and the points first. Tickets are issued by the server only after
                  it has confirmed the payment and the points redemption, never because a
                  page was reached.
                </div>
              ) : (
                <div>
                  <b>No payment form is shown, because none is connected.</b> In the built
                  system this is a Stripe payment component, the amount is created on the
                  server, and card details are entered directly into Stripe&rsquo;s own
                  fields — Accqui never sees or stores a card number. Confirming below only
                  takes you to a sample confirmation screen.
                </div>
              )}
            </div>
          </section>
        </div>

        <aside className="ev-booking" aria-label="Order summary">
          <h2 style={{ margin: "0 0 14px", fontSize: "1rem" }}>Order summary</h2>
          <div className="ev-summary" style={{ borderTop: 0, paddingTop: 0 }}>
            <div className="ev-summary__row">
              <span>
                {quote.quantity} × {formatPence(event.regularPence)}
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
              <span>Total to pay</span>
              <strong>{formatPence(quote.cashTotalPence)}</strong>
            </div>
          </div>

          <p className="ev-note" style={{ marginTop: 12 }}>
            <ShieldCheck size={13} style={{ verticalAlign: -2, marginRight: 5 }} aria-hidden />
            Points balance after this order:{" "}
            <b>{formatPoints(availablePoints - quote.appliedPoints)}</b>
            {quote.unusedRequestedPoints > 0 ? (
              <>
                {" "}
                — {formatPoints(quote.unusedRequestedPoints)} of the points you chose
                could not be used and stay in your balance.
              </>
            ) : null}
          </p>

          {refusal ? (
            <div className="ev-banner ev-banner--closed" style={{ marginBottom: 12 }}>
              <Info size={17} aria-hidden />
              <div>
                <b>This reservation was refused.</b> {refusal.message}
              </div>
            </div>
          ) : null}

          {canReserve ? (
            <form action={reserveAction}>
              <input type="hidden" name="eventId" value={event.id} />
              <input type="hidden" name="quantity" value={quote.quantity} />
              <input type="hidden" name="points" value={quote.appliedPoints} />
              <input type="hidden" name="pricingVersion" value={event.pricingVersion ?? ""} />
              {/* One key per rendered checkout, so a double-click returns the
                  order already created instead of holding the tickets twice. */}
              <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
              <button className="ev-cta" type="submit" style={{ width: "100%", border: 0 }}>
                Reserve tickets and continue to payment
              </button>
            </form>
          ) : (
            <Link className="ev-cta" href={confirmHref}>
              Confirm (sample — no payment)
            </Link>
          )}
          <p className="ev-note" style={{ marginTop: 10, textAlign: "center" }}>
            {canReserve
              ? balance?.source === "rewards-service"
                ? "This holds real inventory in PostgreSQL and places a points hold in the "
                  + "local Rewards service (development identity and database). It charges "
                  + "nothing here and issues no ticket."
                : "This holds real inventory in PostgreSQL and places a points hold with the "
                  + "development Rewards adapter. It charges nothing here, issues no ticket, "
                  + "and spends nothing in the real Rewards ledger."
              : "This button charges nothing and spends no points."}
          </p>
        </aside>
      </div>
    </>
  );
}
