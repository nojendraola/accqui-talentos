import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarX2, Ticket } from "lucide-react";
import { PublicEventsCatalogue } from "@/components/marketing/PublicEventsCatalogue";
import { Logo } from "@/components/ui/Logo";
import { catalogueSource, listCatalogueEvents } from "@/lib/events/catalogue";
import { isOnSale, type PreviewEvent } from "@/lib/events/preview-fixtures";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Live events with £0 booking fees", description: "Search live Accqui events, check ticket availability and sign in to buy with no Accqui booking fee." };

export default async function PublicEventsPage() {
  let events: PreviewEvent[] | null = [];
  if (catalogueSource() === "service") {
    try { events = (await listCatalogueEvents()).filter(isOnSale); } catch { events = null; }
  }
  return <main className="marketplace">
    <nav className="market-nav" aria-label="Accqui Events"><Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" /><div className="market-nav__links"><Link href="/rent-rewards">Rent rewards</Link><Link aria-current="page" href="/events">Events</Link><Link href="/partners">For businesses</Link></div><div className="market-nav__actions"><Link href="/auth/signin?next=/app/events">Sign in</Link><Link className="market-button market-button--ink" href="/auth/signup?next=/events">Join free</Link></div></nav>
    <header className="market-work-head"><div><span className="market-kicker">Accqui Events</span><h1>What’s on.<br />Without the extra fee.</h1></div><div><p>Search every event currently on sale through Accqui. See dates, venues, prices and availability before signing in.</p><div className="market-events-head__math"><span>Typical ticket site</span><b>Ticket + £1.20 or £2 fee</b><span>Accqui</span><strong>Ticket + £0 booking fee</strong></div><div className="market-actions"><Link className="market-button market-button--ink" href="/auth/signin?next=/app/events">Open my tickets <ArrowRight size={15} aria-hidden /></Link><Link className="market-button market-button--line" href="/auth/signup?next=/events">Join free</Link></div></div></header>
    <section className="market-section market-section--catalogue"><div className="market-section__head"><div><span className="market-kicker">On sale now</span><h2>Live events.</h2></div><p>Ticket prices are public. Your points balance, eligible saving and checkout stay securely inside your account.</p></div>
      {events === null ? <div className="market-state" role="status"><Ticket size={26} aria-hidden /><h3>Events are taking a moment to load.</h3><p>Nothing inaccurate is shown while the live service is unavailable. Please try again shortly.</p></div> : events.length === 0 ? <div className="market-state"><CalendarX2 size={26} aria-hidden /><h3>No events are on sale right now.</h3><p>New live events will appear here as soon as tickets are published.</p><Link className="market-button market-button--line" href="/rent-rewards">Explore Rent Rewards</Link></div> : <PublicEventsCatalogue events={events} nowIso={new Date().toISOString()} />}
    </section>
    <section className="market-close"><span className="market-kicker">Why pay just to book?</span><h2>The Accqui booking fee is £0.</h2><p>The ticket has a price. Adding another £1.20 or £2 simply for booking it does not make the night better.</p><Link className="market-button market-button--mint" href="/auth/signup?next=/events">Join Accqui free <ArrowRight size={15} aria-hidden /></Link></section>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></div></footer>
  </main>;
}
