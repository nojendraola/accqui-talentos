import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Info, ShieldCheck } from "lucide-react";
import { PaymentPanel } from "@/app/app/events/[eventId]/pay/PaymentPanel";
import { beginGuestPayment, findGuestReservation, isGuestCheckoutEnabled } from "@/lib/events/guest-checkout";
import { formatPence } from "@/lib/events/preview-fixtures";
import { ReservationRefused } from "@/lib/events/reservations";

export const metadata: Metadata = { title: "Pay for tickets" };

export default async function GuestPayPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ order?: string }>;
}) {
  if (!isGuestCheckoutEnabled()) notFound();
  const eventId = (await params).eventId;
  const orderId = (await searchParams).order;
  if (!orderId) notFound();
  const order = await findGuestReservation(orderId);
  if (!order || order.eventId !== eventId) notFound();

  if (order.status === "PAID" || order.status === "REFUNDED") {
    return <div className="ev-state"><ShieldCheck size={30} aria-hidden /><h2>This order is already paid</h2><Link className="ev-cta" href={`/events/${eventId}/confirmation?order=${orderId}`}>See your tickets</Link></div>;
  }

  let payment: Awaited<ReturnType<typeof beginGuestPayment>> | null = null;
  let refusal: string | null = null;
  try { payment = await beginGuestPayment(orderId); }
  catch (error) { if (error instanceof ReservationRefused) refusal = error.message; else throw error; }

  const total = formatPence(order.payablePence);
  return (
    <>
      <Link className="ev-back ev-public-back" href={`/events/${eventId}`}><ArrowLeft size={16} aria-hidden /> Back to event</Link>
      <div className="ev-head ev-guest-head"><span>Secure checkout · Step 2 of 2</span><h1>Pay for your tickets.</h1><p>Your order total comes from the price frozen when the tickets were reserved.</p></div>
      <div className="ev-detail ev-guest-checkout">
        <div className="ev-detail__main">
          {refusal ? <div className="ev-banner ev-banner--closed"><Info size={17} aria-hidden /><div><b>Payment could not be started.</b> {refusal} Nothing has been charged.</div></div> : null}
          {payment ? <PaymentPanel provider={payment.provider} clientSecret={payment.clientSecret} publishableKey={process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? null} amountLabel={total} returnPath={`/events/${eventId}/confirmation?order=${encodeURIComponent(orderId)}`} /> : null}
        </div>
        <aside className="ev-booking"><span className="ev-booking__label">Order {order.id.slice(0, 8)}</span><div className="ev-summary"><div className="ev-summary__row"><span>{order.quantity} {order.quantity === 1 ? "ticket" : "tickets"}</span><span>{formatPence(order.regularPence * order.quantity)}</span></div><div className="ev-summary__row ev-summary__row--fee"><span>Booking fee</span><span>None</span></div><div className="ev-summary__total"><span>Total</span><strong>{total}</strong></div></div><p className="ev-note"><ShieldCheck size={14} aria-hidden /> Accqui never receives or stores your card number.</p></aside>
      </div>
    </>
  );
}
