import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Mail, RefreshCw, Ticket } from "lucide-react";
import { TicketQr } from "@/components/events/TicketQr";
import { findGuestReservation, guestOrderTickets, isGuestCheckoutEnabled } from "@/lib/events/guest-checkout";
import { formatPence } from "@/lib/events/preview-fixtures";

export const metadata: Metadata = { title: "Ticket confirmation" };

export default async function GuestConfirmationPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ order?: string }>;
}) {
  if (!isGuestCheckoutEnabled()) notFound();
  const eventId = (await params).eventId;
  const orderId = (await searchParams).order;
  if (!orderId) notFound();
  const order = await findGuestReservation(orderId);
  if (!order || order.eventId !== eventId) notFound();
  const issued = order.fulfilmentStatus === "ISSUED" ? await guestOrderTickets(orderId) : undefined;
  const paid = order.status === "PAID" || order.status === "REFUNDED";
  const ready = paid && order.fulfilmentStatus === "ISSUED" && Boolean(issued?.tickets.length);

  return (
    <article className="ev-guest-confirmation">
      <div className={`ev-banner ${ready ? "ev-banner--ok" : "ev-banner--closed"}`} role="status">
        {ready ? <CheckCircle2 size={18} aria-hidden /> : <RefreshCw size={18} aria-hidden />}
        <div>{ready ? <><b>Payment received. Your tickets are ready.</b> A private access link has also been sent to the email address supplied at checkout.</> : paid ? <><b>Payment received. Your tickets are being prepared.</b> Refresh this page in a moment. The server issues tickets only after Stripe confirms payment.</> : <><b>Your payment is still being confirmed.</b> Nothing is inferred from arriving on this page; Accqui waits for Stripe&rsquo;s server confirmation.</>}</div>
      </div>
      <div className="ev-head"><span>Order {order.id.slice(0, 8)}</span><h1>{ready ? "Your tickets." : "Almost there."}</h1><p>{order.quantity} {order.quantity === 1 ? "ticket" : "tickets"} · {formatPence(order.payablePence)} · no booking fee</p></div>
      {ready ? <section className="ev-guest-tickets" aria-label="Your event tickets">{issued?.tickets.map((ticket) => <article className="ev-ticket" key={ticket.id}><div className="ev-ticket__head"><div><span className="ev-ticket__ref">{ticket.reference}</span><h3>Ticket {ticket.ordinal} of {ticket.ofCount}</h3></div><Ticket size={20} aria-hidden /></div><TicketQr credential={ticket.credential} reference={ticket.reference} trustDomain={ticket.trustDomain} size={190} /><p className="ev-note">Show this code at the door. One code admits one person.</p></article>)}</section> : <section className="ev-panel"><h2>Waiting for confirmation</h2><p>Keep this page open or use the private link sent to your email. If payment completed, your order remains recorded while ticket delivery finishes.</p><Link className="ev-cta" href={`/events/${eventId}/confirmation?order=${orderId}`}><RefreshCw size={16} aria-hidden /> Refresh status</Link></section>}
      <section className="ev-panel ev-guest-email"><Mail size={20} aria-hidden /><div><h2>Ticket delivery</h2><p>Your email contains a private link back to these tickets. Your mandatory mobile number is used only for urgent booking or event updates.</p><p>Refund questions: <a href="mailto:support@accqui.com">support@accqui.com</a></p></div></section>
      <Link className="ev-cta ev-cta--ghost" href="/events">Browse more events</Link>
    </article>
  );
}
