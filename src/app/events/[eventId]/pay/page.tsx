import Link from "next/link";
import { notFound } from "next/navigation";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { beginGuestPayment, findGuestReservation } from "@/lib/events/guest-checkout";
import { formatPence } from "@/lib/events/preview-fixtures";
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
  return <main className="marketplace"><div className="market-event-detail" style={{ maxWidth: 760 }}>
    <Link className="market-back" href={`/events/${event.id}`}>← Back to event</Link>
    <span className="market-kicker">Secure payment</span><h1>Pay {formatPence(reservation.payablePence)}</h1>
    <p>{reservation.quantity} {reservation.quantity === 1 ? "ticket" : "tickets"} for {event.title} · £0 booking fee</p>
    <PaymentPanel provider={session.provider} clientSecret={session.clientSecret}
      publishableKey={process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? null}
      amountLabel={formatPence(reservation.payablePence)}
      returnPath={`/events/${event.id}/confirmation?order=${encodeURIComponent(order)}`} />
  </div></main>;
}
