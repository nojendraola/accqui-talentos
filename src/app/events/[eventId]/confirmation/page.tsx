import Link from "next/link";
import { notFound } from "next/navigation";
import { Check, Mail, RefreshCw, TicketCheck } from "lucide-react";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { findGuestReservation } from "@/lib/events/guest-checkout";
import { formatPence } from "@/lib/events/preview-fixtures";

export const dynamic = "force-dynamic";
export default async function GuestConfirmation({ params, searchParams }: {
  params: Promise<{ eventId: string }>; searchParams: Promise<{ order?: string }>;
}) {
  const { eventId } = await params;
  const { order } = await searchParams;
  if (!order) notFound();
  const [reservation, event] = await Promise.all([findGuestReservation(order).catch(() => undefined), findCatalogueEvent(eventId)]);
  if (!reservation || reservation.eventId !== eventId || !event) notFound();
  const paid = reservation.status === "PAID" || reservation.status === "REFUNDED";
  return <main className="marketplace"><div className="market-event-detail market-confirmation">
    <div className="market-checkout-progress" aria-label="Checkout progress"><b><span>1</span> Tickets &amp; details</b><i></i><b><span>2</span> Payment</b><i></i><b aria-current="step"><span>3</span> Confirmation</b></div>
    <div className={`market-confirmation__icon ${paid ? "is-paid" : ""}`}>{paid ? <Check size={34} aria-hidden /> : <RefreshCw size={30} aria-hidden />}</div>
    <span className="market-kicker">Order {order.slice(0, 8).toUpperCase()}</span>
    <h1>{paid ? "You’re going!" : "We’re confirming your payment"}</h1>
    <p>{paid ? "Your booking is confirmed and your tickets are on their way by email." : "Stripe is still confirming the payment. Refresh this page in a moment—do not pay again."}</p>
    <div className="market-confirmation__receipt"><div><TicketCheck size={20} aria-hidden /><span><small>Event</small><b>{event.title}</b></span></div><div><Mail size={20} aria-hidden /><span><small>Delivery</small><b>Accqui confirmation and ticket references by email</b></span></div><div><span><small>Tickets</small><b>{reservation.quantity} × Standard</b></span><strong>{formatPence(reservation.payablePence)}</strong></div><div><span><small>Booking fee</small><b>Accqui</b></span><strong className="market-ticket-summary__free">£0.00</strong></div></div>
    <p className="market-confirmation__help">Keep the confirmation email and ticket references for check-in. For refund enquiries, contact <a href="mailto:support@accqui.com">support@accqui.com</a>.</p>
    <div className="market-actions"><Link className="market-button market-button--ink" href="/events">Discover more events</Link><Link className="market-button market-button--line" href={`/events/${eventId}`}>Event details</Link></div>
  </div></main>;
}
