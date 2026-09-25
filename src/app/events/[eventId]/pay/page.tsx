import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, MapPin, ShieldCheck } from "lucide-react";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { beginGuestPayment, findGuestReservation } from "@/lib/events/guest-checkout";
import { artworkStyle, formatEventWhen, formatPence } from "@/lib/events/preview-fixtures";
import { PaymentPanel } from "@/app/app/events/[eventId]/pay/PaymentPanel";

export const dynamic = "force-dynamic";
export default async function GuestPay({ params, searchParams }: {
  params: Promise<{ eventId: string }>; searchParams: Promise<{ order?: string }>;
}) {
  const { eventId } = await params;
  const { order } = await searchParams;
  if (!order) notFound();
  const [event, reservation] = await Promise.all([
    findCatalogueEvent(eventId), findGuestReservation(order).catch(() => undefined),
  ]);
  if (!event || !reservation || reservation.eventId !== eventId) notFound();
  if (reservation.status === "PAID" || reservation.status === "REFUNDED") {
    return <main className="marketplace"><div className="market-event-detail"><h1>Payment received</h1><p>Your tickets are being sent by email.</p></div></main>;
  }
  const session = await beginGuestPayment(order);
  const when = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
  return <main className="marketplace"><div className="market-event-detail market-checkout-shell">
    <Link className="market-back" href={`/events/${event.id}/checkout?q=${reservation.quantity}`}>← Back to details</Link>
    <div className="market-checkout-progress" aria-label="Checkout progress"><b><span>1</span> Tickets &amp; details</b><i></i><b aria-current="step"><span>2</span> Payment</b><i></i><b><span>3</span> Confirmation</b></div>
    <div className="market-checkout-title"><span className="market-kicker">Secure payment</span><h1>Pay {formatPence(reservation.payablePence)}</h1><p>Your tickets remain reserved while you complete payment.</p></div>
    <div className="market-checkout-grid"><PaymentPanel provider={session.provider} clientSecret={session.clientSecret}
      publishableKey={process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? null}
      amountLabel={formatPence(reservation.payablePence)}
      returnPath={`/events/${event.id}/confirmation?order=${encodeURIComponent(order)}`} customerFacing />
      <aside className="market-order-card" aria-label="Order summary"><div className="market-order-card__art" style={artworkStyle(event)}></div><div className="market-order-card__body"><span className="market-kicker">Your order</span><h2>{event.title}</h2><p><CalendarDays size={16} aria-hidden /><span><b>{when.date}</b>{when.time}</span></p><p><MapPin size={16} aria-hidden /><span><b>{event.venueName}</b>{event.city}</span></p><div className="market-order-card__price"><span>{reservation.quantity} × Standard ticket</span><b>{formatPence(reservation.payablePence)}</b><span>Accqui booking fee</span><b className="market-ticket-summary__free">£0.00</b></div><small><ShieldCheck size={14} aria-hidden /> Secure payment and immediate email delivery after confirmation.</small></div></aside>
    </div>
  </div></main>;
}
