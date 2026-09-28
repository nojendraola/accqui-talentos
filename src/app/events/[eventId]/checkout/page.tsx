import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, MapPin, ShieldCheck } from "lucide-react";
import { GuestCheckoutForm } from "@/components/events/GuestCheckoutForm";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { artworkStyle, formatEventWhen, formatPence, isOnSale, remaining } from "@/lib/events/preview-fixtures";
import { newIdempotencyKey } from "@/lib/events/reservations";

export const dynamic = "force-dynamic";
export default async function GuestCheckout({ params, searchParams }: {
  params: Promise<{ eventId: string }>; searchParams: Promise<{ error?: string; q?: string }>;
}) {
  const event = await findCatalogueEvent((await params).eventId);
  if (!event) notFound();
  if (!isOnSale(event)) {
    return <main className="marketplace"><div className="market-event-detail market-checkout-shell">
      <Link className="market-back" href={`/events/${event.id}`}>← Back to event</Link>
      <div className="market-checkout-title"><span className="market-kicker">Sales closed</span><h1>This event has finished.</h1><p>Nothing has been charged. Existing bookings, confirmations and QR tickets are unaffected.</p></div>
      <div className="market-actions"><Link className="market-button market-button--ink" href="/events">Browse events</Link><a className="market-button market-button--line" href="mailto:support@accqui.com">Contact support</a></div>
    </div></main>;
  }
  const query = await searchParams;
  const error = query.error;
  const errorMessage = error === "pricing_changed"
    ? "The ticket price changed while you were booking. Please review the updated total and try again. Nothing has been charged."
    : error === "unavailable"
      ? "Checkout is temporarily unavailable. Please try again in a moment. Nothing has been charged."
      : "Please enter a valid name, email and mobile number. UK mobile numbers can start 07 or +44. Nothing has been charged.";
  const requested = Number.parseInt(query.q ?? "1", 10);
  const initialQuantity = Number.isSafeInteger(requested) ? Math.min(10, remaining(event), Math.max(1, requested)) : 1;
  const when = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
  return <main className="marketplace"><div className="market-event-detail market-checkout-shell">
    <Link className="market-back" href={`/events/${event.id}`}>← Back to event</Link>
    <div className="market-checkout-progress" aria-label="Checkout progress"><b aria-current="step"><span>1</span> Tickets &amp; details</b><i></i><b><span>2</span> Payment</b><i></i><b><span>3</span> Confirmation</b></div>
    <div className="market-checkout-title"><span className="market-kicker">Secure guest checkout</span><h1>Complete your booking</h1><p>No account needed. Your tickets are emailed after payment.</p></div>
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
