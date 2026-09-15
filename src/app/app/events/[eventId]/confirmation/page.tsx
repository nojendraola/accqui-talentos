// Sample confirmation.
//
// ── THE MOST IMPORTANT THING ON THIS PAGE IS WHAT IT DOES NOT DO ────────────
// Reaching this URL issues nothing. In the built system, arriving at a success
// URL in a browser must NEVER be what creates a ticket: the browser can be
// pointed at any address. Tickets are issued once, server-side, only after the
// payment provider has been independently verified and the points redemption has
// committed — and the customer sees "payment received, confirming tickets" until
// that has happened.
//
// This page is a drawing of the end state. No order exists, no payment was taken,
// no points were debited, no email was sent, and the credentials shown are not
// admissible.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Mail, Ticket } from "lucide-react";
import { quoteTickets } from "@/lib/events/pricing";
import {
  formatEventTime,
  formatPence,
  formatPoints,
  purchasableLimit,
  PREVIEW_AVAILABLE_POINTS,
} from "@/lib/events/preview-fixtures";
import { findCatalogueEvent } from "@/lib/events/catalogue";

export const metadata: Metadata = { title: "Order confirmed (sample)" };

type Props = {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ quantity?: string; points?: string }>;
};

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

export default async function ConfirmationPage({ params, searchParams }: Props) {
  const { eventId } = await params;
  const query = await searchParams;
  const event = await findCatalogueEvent(eventId);
  if (!event) notFound();

  const quantity = clampInt(query.quantity, 1, 1, Math.max(purchasableLimit(event), 1));
  const points = clampInt(query.points, 0, 0, PREVIEW_AVAILABLE_POINTS);
  const outcome = quoteTickets({
    quantity,
    regularPence: event.regularPence,
    minimumPence: event.minimumPence,
    requestedPoints: points,
    availablePoints: PREVIEW_AVAILABLE_POINTS,
  });
  if (!outcome.ok) notFound();
  const quote = outcome.quote;

  return (
    <>
      <div className="ev-banner ev-banner--ok" role="status">
        <CheckCircle2 size={18} aria-hidden />
        <div>
          <b>Sample order confirmed.</b> This is a demonstration. No payment was taken,
          no Accqui Points were spent, and no email was sent.
        </div>
      </div>

      <div className="ev-head">
        <span>Sample order ACQ-DEMO-0001</span>
        <h1>You&rsquo;re going to {event.title}</h1>
        <p>
          {quantity} {quantity === 1 ? "ticket" : "tickets"} ·{" "}
          {formatEventTime(event.startsAt)} · {event.venueName}, {event.city}
        </p>
      </div>

      <div className="ev-detail">
        <div className="ev-detail__main">
          <section className="ev-panel">
            <h2>What you paid</h2>
            <div className="ev-summary" style={{ borderTop: 0, paddingTop: 0 }}>
              <div className="ev-summary__row">
                <span>
                  {quantity} × {formatPence(event.regularPence)}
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
                <span>Paid</span>
                <strong>{formatPence(quote.cashTotalPence)}</strong>
              </div>
            </div>
          </section>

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

          <section className="ev-panel">
            <h2>Email</h2>
            <div className="ev-banner ev-banner--closed" style={{ marginBottom: 0 }}>
              <Mail size={17} aria-hidden />
              <div>
                <b>No email was sent.</b> In the built system a confirmation with your
                tickets is emailed, and if that delivery fails the order still stands —
                the same tickets are re-sent, never new ones, and never a second charge.
              </div>
            </div>
          </section>
        </div>

        <aside className="ev-booking">
          <h2 style={{ margin: "0 0 10px", fontSize: "1rem" }}>Order</h2>
          <ul className="ev-lines" style={{ marginTop: 0 }}>
            {quote.lines.map((line) => (
              <li key={line.ordinal}>
                <span>Ticket {line.ordinal}</span>
                <span>
                  <b>{formatPence(line.cashPence)}</b>{" "}
                  {line.appliedPoints > 0 ? <em>+ {formatPoints(line.appliedPoints)} pts</em> : null}
                </span>
              </li>
            ))}
          </ul>
          <p className="ev-note" style={{ marginTop: 12 }}>
            These per-ticket amounts are what a refund would return. They are frozen at
            purchase and never recalculated afterwards.
          </p>
        </aside>
      </div>
    </>
  );
}
