import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarDays, MapPin, ShieldCheck, Ticket } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { PublicTicketPicker } from "@/components/events/PublicTicketPicker";
import { ShareEventButton } from "@/components/events/ShareEventButton";
import { catalogueSource, findCatalogueEvent } from "@/lib/events/catalogue";
import { artworkStyle, formatEventWhen, formatPence, isOnSale, remaining } from "@/lib/events/preview-fixtures";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ eventId: string }> };

async function liveEvent(eventId: string) {
  if (catalogueSource() !== "service") return undefined;
  try { return await findCatalogueEvent(eventId); } catch { return undefined; }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const event = await liveEvent((await params).eventId);
  return event ? { title: event.title, description: event.strapline } : { title: "Event not found" };
}

export default async function PublicEventDetail({ params }: Props) {
  const event = await liveEvent((await params).eventId);
  if (!event) notFound();
  const onSale = isOnSale(event);
  const when = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
  const next = `/app/events/${event.id}`;
  return <main className="marketplace">
    <nav className="market-nav" aria-label="Accqui Events"><Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" /><div className="market-nav__links"><Link href="/rent-rewards">Rent rewards</Link><Link aria-current="page" href="/events">Events</Link><Link href="/partners">For businesses</Link></div><div className="market-nav__actions"><Link href="/auth/signin?next=/app/events">Sign in</Link><Link className="market-button market-button--ink" href="/auth/signup?next=/events">Join free</Link></div></nav>
    <div className="market-event-detail">
      <Link className="market-back" href="/events"><ArrowLeft size={16} aria-hidden /> All live events</Link>
      <div className="market-event-detail__grid">
        <div className="market-event-detail__art" style={{ ...artworkStyle(event), backgroundSize: "contain", backgroundRepeat: "no-repeat", backgroundColor: "#090000" }}><span>{onSale ? (remaining(event) <= 10 ? `Only ${remaining(event)} left` : "Tickets available") : "Event ended"}</span><b>£0 booking fee</b></div>
        <article className="market-event-detail__body"><span className="market-kicker">{onSale ? "On sale · Accqui Events" : "Past event"}</span><h1>{event.title}</h1><p className="market-event-detail__lead">{event.strapline}</p><div className="market-detail-facts"><div><CalendarDays size={18} aria-hidden /><span><b>{when.date}</b>{when.time}</span></div><div><MapPin size={18} aria-hidden /><span><b>{event.venueName}</b>{event.venueAddress}, {event.city}</span></div><div><Ticket size={18} aria-hidden /><span><b>{formatPence(event.regularPence)} per ticket</b>{onSale ? `${remaining(event)} remaining in Accqui’s allocation` : "This event has finished"}</span></div><div><ShieldCheck size={18} aria-hidden /><span><b>£0 Accqui booking fee</b>Guest checkout · Secure Stripe payment</span></div></div><div className="market-event-detail__actions">{onSale ? <Link className="market-button market-button--ink" href="#tickets">Choose tickets — from {formatPence(event.regularPence)} <ArrowRight size={15} aria-hidden /></Link> : null}<ShareEventButton eventId={event.id} title={event.title} /><Link className="market-button market-button--line" href={`/auth/signin?next=${encodeURIComponent(next)}`}>My tickets</Link></div><p className="market-event-detail__note">{onSale ? "No account needed. Mobile number is required and QR tickets are delivered by email. Points can be used after Rent Rewards launches." : "Ticket sales are closed. Existing customers can still access their confirmation and QR tickets."}</p></article>
      </div>
      <div className="market-booking-layout">
        <div className="market-event-copy"><section><span className="market-kicker">About this event</span><h2>What to expect.</h2><p>{event.description}</p></section>{event.entryConditions.length > 0 && <section><span className="market-kicker">Before you book</span><h2>Entry information.</h2><ul>{event.entryConditions.map((condition) => <li key={condition}>{condition}</li>)}</ul><p className="market-event-support">Questions about refunds or your booking? <a href="mailto:support@accqui.com">support@accqui.com</a></p></section>}</div>
        {onSale
          ? <PublicTicketPicker eventId={event.id} pricePence={event.regularPence} available={remaining(event)} />
          : <aside className="market-order-card" id="tickets"><div className="market-order-card__body"><span className="market-kicker">Sales closed</span><h2>This event has finished.</h2><p>Existing customers can still access their confirmation and QR tickets.</p><a className="market-button market-button--line" href="mailto:support@accqui.com">Contact support</a></div></aside>}
      </div>
    </div>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></div></footer>
  </main>;
}
