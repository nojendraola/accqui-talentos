import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, MapPin, ShieldCheck } from "lucide-react";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { findGuestReservation } from "@/lib/events/guest-checkout";
import { orderPageEvent } from "@/lib/events/reservations";
import { orderState, UNCONFIRMED_TICKET_DELIVERY } from "@/lib/events/order-state";
import { artworkStyle, formatEventWhen, formatPence } from "@/lib/events/preview-fixtures";
import { GuestPaymentChoices } from "./GuestPaymentChoices";

export const dynamic = "force-dynamic";
export default async function GuestPay({ params, searchParams }: {
  params: Promise<{ eventId: string }>; searchParams: Promise<{ order?: string }>;
}) {
  const { eventId } = await params;
  const { order } = await searchParams;
  if (!order) notFound();
  const [catalogueEvent, reservation] = await Promise.all([
    findCatalogueEvent(eventId).catch(() => undefined), findGuestReservation(order).catch(() => undefined),
  ]);
  const event = orderPageEvent(catalogueEvent, reservation);
  if (!event || !reservation || reservation.eventId !== eventId) notFound();
  const state = orderState(reservation);
  if (!state.payable) {
    return <main className="marketplace"><div className="market-event-detail"><h1>{state.title}</h1><p>{state.message}</p><p>{UNCONFIRMED_TICKET_DELIVERY}</p><Link className="market-button market-button--ink" href={`/events/${eventId}/confirmation?order=${encodeURIComponent(order)}`}>View order confirmation</Link></div></main>;
  }
  const when = formatEventWhen(event.startsAt, catalogueEvent?.endsAt ?? reservation.event?.endsAt ?? event.startsAt, catalogueEvent?.timezone ?? reservation.event?.timezone ?? "Europe/London");
  return <main className="marketplace"><div className="market-event-detail market-checkout-shell">
    <Link className="market-back" href={`/events/${event.id}/checkout?order=${encodeURIComponent(order)}`}>← Back to details</Link>
    <div className="market-checkout-progress" aria-label="Checkout progress"><b><span>1</span> Tickets &amp; details</b><i></i><b aria-current="step"><span>2</span> Payment</b><i></i><b><span>3</span> Confirmation</b></div>
    <div className="market-checkout-title"><span className="market-kicker">Secure payment</span><h1>Pay {formatPence(reservation.payablePence)}</h1><p>Your tickets remain reserved while you complete payment.</p></div>
    <div className="market-checkout-grid"><GuestPaymentChoices orderId={order}
      amountPence={reservation.payablePence} currency={reservation.currency ?? "GBP"}
      publishableKey={process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? null}
      amountLabel={formatPence(reservation.payablePence)}
      returnPath={`/events/${event.id}/confirmation?order=${encodeURIComponent(order)}`} />
      <aside className="market-order-card" aria-label="Order summary"><div className="market-order-card__art" style={catalogueEvent ? artworkStyle(catalogueEvent) : undefined}></div><div className="market-order-card__body"><span className="market-kicker">Your order</span><h2>{event.title}</h2><p><CalendarDays size={16} aria-hidden /><span><b>{when.date}</b>{when.time}</span></p><p><MapPin size={16} aria-hidden /><span><b>{event.venueName}</b>{event.city}</span></p><div className="market-order-card__price"><span>{reservation.quantity} × Standard ticket</span><b>{formatPence(reservation.payablePence)}</b><span>Accqui booking fee</span><b className="market-ticket-summary__free">£0.00</b></div><small><ShieldCheck size={14} aria-hidden /> Secure payment. Tickets are issued after payment is confirmed; email delivery is checked separately.</small></div></aside>
    </div>
  </div></main>;
}
