import Link from "next/link";
import { notFound } from "next/navigation";
import { findGuestReservation } from "@/lib/events/guest-checkout";

export const dynamic = "force-dynamic";
export default async function GuestConfirmation({ params, searchParams }: {
  params: Promise<{ eventId: string }>; searchParams: Promise<{ order?: string }>;
}) {
  const { eventId } = await params;
  const { order } = await searchParams;
  if (!order) notFound();
  const reservation = await findGuestReservation(order).catch(() => undefined);
  if (!reservation || reservation.eventId !== eventId) notFound();
  const paid = reservation.status === "PAID" || reservation.status === "REFUNDED";
  return <main className="marketplace"><div className="market-event-detail" style={{ maxWidth: 720 }}>
    <span className="market-kicker">Order {order.slice(0, 8).toUpperCase()}</span>
    <h1>{paid ? "Your booking is confirmed" : "We’re confirming your payment"}</h1>
    <p>{paid ? "Your tickets will be sent to the email used at checkout. Keep that email ready at the door." : "Stripe is still confirming the payment. Refresh this page in a moment; no second payment is needed."}</p>
    <p>For refund enquiries, contact <a href="mailto:support@accqui.com">support@accqui.com</a>.</p>
    <Link className="market-button market-button--ink" href={`/events/${eventId}`}>Back to event</Link>
  </div></main>;
}
