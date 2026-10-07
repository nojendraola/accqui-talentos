// Step 3: pay.
//
// The amount shown here is the one the BOOKING SERVICE computed from the
// order's frozen pricing. This page does not compute it, cannot change it, and
// does not send it anywhere — it asks the service to begin a payment and
// renders what comes back.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Info, ShieldCheck } from "lucide-react";
import { formatEventTime, formatPence } from "@/lib/events/preview-fixtures";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { beginPayment, findReservation, orderPageEvent, ReservationRefused } from "@/lib/events/reservations";
import { PaymentPanel } from "./PaymentPanel";
import { simulatePaymentAction } from "./actions";

export const metadata: Metadata = { title: "Payment" };

type Props = {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ order?: string }>;
};

export default async function PayPage({ params, searchParams }: Props) {
  const { eventId } = await params;
  const { order: orderId } = await searchParams;
  if (!orderId) notFound();

  const reservation = await findReservation(orderId);
  if (!reservation || reservation.eventId !== eventId) notFound();
  // The catalogue while the event is published; after sales close it has left
  // the catalogue, and a checkout already in progress may still be paid inside
  // the checkout window, so the page is drawn from the customer's own order.
  const event = orderPageEvent(await findCatalogueEvent(eventId).catch(() => undefined), reservation);
  if (!event) notFound();

  // Already paid: send them to the confirmation rather than offering to pay
  // twice. The confirmation is the only screen that describes an order's state.
  if (reservation.status === "PAID" || reservation.status === "REFUNDED") {
    return (
      <div className="ev-state">
        <ShieldCheck size={30} aria-hidden />
        <h2>{reservation.status === "REFUNDED" ? "This order is recorded as refunded" : "This order is already paid"}</h2>
        <Link className="ev-cta" href={`/app/events/${event.id}/confirmation?order=${orderId}`}>
          See your order
        </Link>
      </div>
    );
  }

  let session: Awaited<ReturnType<typeof beginPayment>> | null = null;
  let refusal: string | null = null;
  try {
    session = await beginPayment(orderId);
  } catch (error) {
    if (error instanceof ReservationRefused) refusal = error.message;
    else throw error;
  }

  const amountLabel = formatPence(reservation.payablePence);

  return (
    <>
      <Link className="ev-back" href={`/app/events/${event.id}`}>
        <ArrowLeft size={16} aria-hidden /> Back to event
      </Link>

      <div className="ev-head" style={{ marginTop: 12 }}>
        <span>Step 3 of 3</span>
        <h1>Pay for your tickets</h1>
        <p>
          {reservation.quantity} {reservation.quantity === 1 ? "ticket" : "tickets"} ·{" "}
          {formatEventTime(event.startsAt)} · {event.venueName}
        </p>
      </div>

      <div className="ev-detail">
        <div className="ev-detail__main">
          {refusal ? (
            <div className="ev-banner ev-banner--closed">
              <Info size={17} aria-hidden />
              <div>
                <b>Payment could not be started.</b> {refusal} We cannot confirm the
                current payment or reservation state here. Check this order before
                trying to pay again, or contact support.
              </div>
            </div>
          ) : session ? (
            <PaymentPanel
              provider={session.provider}
              clientSecret={session.clientSecret}
              publishableKey={process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? null}
              amountLabel={amountLabel}
              returnPath={`/app/events/${event.id}/confirmation?order=${encodeURIComponent(orderId)}`}
              simulate={session.provider === "development"
                ? async (outcome: string) => {
                  "use server";
                  await simulatePaymentAction(event.id, orderId, outcome);
                }
                : undefined}
            />
          ) : null}
        </div>

        <aside className="ev-booking" aria-label="Payment summary">
          <h2 style={{ margin: "0 0 14px", fontSize: "1rem" }}>What you will pay</h2>
          <div className="ev-summary" style={{ borderTop: 0, paddingTop: 0 }}>
            {reservation.pointsApplied > 0 ? (
              <div className="ev-summary__row ev-summary__row--discount">
                <span>Accqui Points ({reservation.pointsApplied.toLocaleString("en-GB")})</span>
                <span>− {formatPence(reservation.discountPence)}</span>
              </div>
            ) : null}
            <div className="ev-summary__row ev-summary__row--fee">
              <span>Booking fee</span>
              <span>None</span>
            </div>
            <div className="ev-summary__total">
              <span>Total</span>
              <strong>{amountLabel}</strong>
            </div>
          </div>
          <p className="ev-note" style={{ marginTop: 12 }}>
            This amount was calculated by the server from the prices frozen on your order.
            It cannot be changed from this page.
            {reservation.pointsApplied > 0
              ? ` The ${reservation.pointsApplied.toLocaleString("en-GB")} points are already held for this order, `
                + "so your available balance elsewhere is lower until it is paid or released. They are not lost."
              : null}
          </p>
        </aside>
      </div>
    </>
  );
}
