import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarDays, CalendarX2, MapPin, Ticket } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { catalogueSource, listCatalogueEvents } from "@/lib/events/catalogue";
import { artworkStyle, formatEventTime, formatPence, isOnSale, remaining, type PreviewEvent } from "@/lib/events/preview-fixtures";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Live events with £0 booking fees", description: "See live Accqui events, check ticket availability and sign in to buy with no Accqui booking fee." };

function EventCard({ event }: { event: PreviewEvent }) {
  const left = remaining(event);
  const next = `/app/events/${event.id}`;
  return <article className="market-event-card"><div className="market-event-card__art" style={artworkStyle(event)}><span>{left <= 10 ? `Only ${left} left` : "Tickets available"}</span><b>£0 booking fee</b></div><div className="market-event-card__body"><span className="market-kicker">Live event</span><h2>{event.title}</h2><p>{event.strapline}</p><dl><div><dt><CalendarDays size={15} aria-hidden /> When</dt><dd>{formatEventTime(event.startsAt)}</dd></div><div><dt><MapPin size={15} aria-hidden /> Where</dt><dd>{event.venueName}, {event.city}</dd></div></dl><div className="market-event-card__foot"><span>Tickets from <strong>{formatPence(event.regularPence)}</strong></span><Link className="market-button market-button--ink" href={`/auth/signin?next=${encodeURIComponent(next)}`}>Sign in to buy <ArrowRight size={14} aria-hidden /></Link></div><small>Availability is confirmed at checkout. Your eligible points saving appears after sign-in.</small></div></article>;
}

export default async function PublicEventsPage() {
  let events: PreviewEvent[] | null = [];
  if (catalogueSource() === "service") {
    try { events = (await listCatalogueEvents()).filter(isOnSale); } catch { events = null; }
  }
  return <main className="marketplace">
    <nav className="market-nav" aria-label="Accqui Events"><Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" /><div className="market-nav__links"><Link href="/rent-rewards">Rent rewards</Link><Link aria-current="page" href="/events">Events</Link><Link href="/partners">For businesses</Link></div><div className="market-nav__actions"><Link href="/auth/signin?next=/app/events">Sign in</Link><Link className="market-button market-button--ink" href="/auth/signup?next=/events">Join free</Link></div></nav>
    <header className="market-events-head"><div><span className="market-kicker">Accqui Events</span><h1>What’s on.<br />Without the extra fee.</h1></div><div><p>See every event currently on sale through Accqui. Sign in to buy tickets, use eligible Accqui Points and pay a £0 Accqui booking fee.</p><div className="market-events-head__math"><span>Typical ticket site</span><b>Ticket + £1.20 or £2 fee</b><span>Accqui</span><strong>Ticket + £0 booking fee</strong></div></div></header>
    <section className="market-section market-section--events"><div className="market-section__head"><div><span className="market-kicker">On sale now</span><h2>Live events.</h2></div><p>Ticket prices are public. Your points balance, eligible saving and checkout stay in your account.</p></div>
      {events === null ? <div className="market-state" role="status"><Ticket size={26} aria-hidden /><h3>Events are taking a moment to load.</h3><p>Nothing inaccurate is shown while the live service is unavailable. Please try again shortly.</p></div> : events.length === 0 ? <div className="market-state"><CalendarX2 size={26} aria-hidden /><h3>No events are on sale right now.</h3><p>New live events will appear here as soon as tickets are published.</p><Link className="market-button market-button--line" href="/rent-rewards">Explore Rent Rewards</Link></div> : <div className="market-event-grid" data-event-catalogue="live">{events.map((event) => <EventCard event={event} key={event.id} />)}</div>}
    </section>
    <section className="market-close"><span className="market-kicker">Why pay just to book?</span><h2>The Accqui booking fee is £0.</h2><p>The ticket has a price. Adding another £1.20 or £2 simply for booking it does not make the night better.</p><Link className="market-button market-button--mint" href="/auth/signup?next=/events">Join Accqui free <ArrowRight size={15} aria-hidden /></Link></section>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></div></footer>
  </main>;
}
