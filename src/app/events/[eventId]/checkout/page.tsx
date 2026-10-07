import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, MapPin, ShieldCheck } from "lucide-react";
import { GuestCheckoutForm } from "@/components/events/GuestCheckoutForm";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { artworkStyle, formatEventWhen, formatPence, isOnSale, remaining, saleState } from "@/lib/events/preview-fixtures";
import { newIdempotencyKey, orderPageEvent } from "@/lib/events/reservations";
import { findGuestReservation } from "@/lib/events/guest-checkout";
import { guestCheckoutRefusal, orderState } from "@/lib/events/order-state";

export const dynamic = "force-dynamic";
export default async function GuestCheckout({ params, searchParams }: {
  params: Promise<{ eventId: string }>; searchParams: Promise<{ error?: string; q?: string; order?: string }>;
}) {
  const { eventId } = await params;
  const query = await searchParams;
  // Existing reservations are immutable. Review/resume them without creating a
  // second basket, even when the event is no longer published for new sales.
  if (query.order) {
    const reservation = await findGuestReservation(query.order).catch(() => undefined);
    if (!reservation || reservation.eventId !== eventId) notFound();
    const event = orderPageEvent(undefined, reservation);
    if (!event) notFound();
    const state = orderState(reservation);
    return <main className="marketplace"><div className="market-event-detail market-checkout-shell">
      <div className="market-checkout-title"><span className="market-kicker">Existing order</span><h1>{event.title}</h1><p>{state.title}. {state.message}</p></div>
      <p>{reservation.quantity} × Standard ticket · {state.amountLabel}: {formatPence(reservation.payablePence)}</p>
      <p>Your accepted quantity and price are frozen. Contact support if the booking details need attention.</p>
      <div className="market-actions">{state.payable ? <Link className="market-button market-button--ink" href={`/events/${eventId}/pay?order=${encodeURIComponent(reservation.id)}`}>Resume payment</Link> : null}<Link className="market-button market-button--line" href={`/events/${eventId}/confirmation?order=${encodeURIComponent(reservation.id)}`}>View order confirmation</Link><a className="market-button market-button--line" href="mailto:support@accqui.com">Contact support</a></div>
    </div></main>;
  }
  const event = await findCatalogueEvent(eventId);
  if (!event) notFound();
  if (!isOnSale(event)) {
    return <main className="marketplace"><div className="market-event-detail market-checkout-shell">
      <Link className="market-back" href={`/events/${event.id}`}>← Back to event</Link>
      <div className="market-checkout-title"><span className="market-kicker">{saleState(event).label}</span><h1>{saleState(event).message}</h1><p>Use your existing payment or confirmation link to check a previous booking.</p></div>
      <div className="market-actions"><Link className="market-button market-button--ink" href="/events">Browse events</Link><a className="market-button market-button--line" href="mailto:support@accqui.com">Contact support</a></div>
    </div></main>;
  }
  const error = query.error;
  const errorMessage = error ? guestCheckoutRefusal(error) : "";
  const requested = Number.parseInt(query.q ?? "1", 10);
  const initialQuantity = Number.isSafeInteger(requested) ? Math.min(10, remaining(event), Math.max(1, requested)) : 1;
  const when = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
  return <main className="marketplace"><div className="market-event-detail market-checkout-shell">
    <Link className="market-back" href={`/events/${event.id}`}>← Back to event</Link>
    <div className="market-checkout-progress" aria-label="Checkout progress"><b aria-current="step"><span>1</span> Tickets &amp; details</b><i></i><b><span>2</span> Payment</b><i></i><b><span>3</span> Confirmation</b></div>
    <div className="market-checkout-title"><span className="market-kicker">Secure guest checkout</span><h1>Complete your booking</h1><p>No account needed. Check your order for ticket issuance after payment; email delivery is a separate step.</p></div>
    {error ? <p role="alert" className="ev-note ev-note--error">{errorMessage}</p> : null}
    <div className="market-checkout-grid">
      <GuestCheckoutForm eventId={event.id} pricingVersion={event.pricingVersion} idempotencyKey={newIdempotencyKey()} pricePence={event.regularPence} available={remaining(event)} initialQuantity={initialQuantity} />
      <aside className="market-order-card" aria-label="Order summary">
        <div className="market-order-card__art" style={{ ...artworkStyle(event), backgroundSize: "contain", backgroundRepeat: "no-repeat", backgroundColor: "#090000" }}></div>
        <div className="market-order-card__body"><span className="market-kicker">Your order</span><h2>{event.title}</h2><p><CalendarDays size={16} aria-hidden /> <span><b>{when.date}</b>{when.time}</span></p><p><MapPin size={16} aria-hidden /> <span><b>{event.venueName}</b>{event.city}</span></p><div className="market-order-card__price"><span>Standard ticket</span><b>{formatPence(event.regularPence)} each</b><span>Accqui booking fee</span><b className="market-ticket-summary__free">£0.00</b></div><small><ShieldCheck size={14} aria-hidden /> Availability and price are confirmed before payment.</small></div>
      </aside>
    </div>
    <p className="market-checkout-account">Already have Accqui? <Link href={`/auth/signin?next=${encodeURIComponent(`/app/events/${event.id}`)}`}>Sign in to use your account</Link>. Points will be available after Rent Rewards launches.</p>
  </div></main>;
}
