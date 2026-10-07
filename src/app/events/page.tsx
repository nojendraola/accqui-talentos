import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarX2, CreditCard, MailCheck, Search, Ticket } from "lucide-react";
import { PublicEventsCatalogue } from "@/components/marketing/PublicEventsCatalogue";
import { Logo } from "@/components/ui/Logo";
import { catalogueSource, listCatalogueEvents } from "@/lib/events/catalogue";
import { isOnSale, type PreviewEvent } from "@/lib/events/preview-fixtures";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Find events with £0 Accqui booking fee", description: "Discover live Accqui events, choose tickets and check out securely as a guest with no Accqui booking fee." };

export default async function PublicEventsPage() {
  let events: PreviewEvent[] | null = [];
  if (catalogueSource() === "service") {
    try { events = (await listCatalogueEvents()).filter(isOnSale); } catch { events = null; }
  }
  return <main className="marketplace">
    <nav className="market-nav" aria-label="Accqui Events"><Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" /><div className="market-nav__links"><Link href="/rent-rewards">Rent rewards</Link><Link aria-current="page" href="/events">Events</Link><Link href="/partners">For businesses</Link></div><div className="market-nav__actions"><Link href="/auth/signin?next=/app/events">Sign in</Link><Link className="market-button market-button--ink" href="/auth/signup?next=/events">Join free</Link></div></nav>
    <header className="market-work-head"><div><span className="market-kicker">Accqui Events</span><h1>Find the night.<br />Skip the fee.</h1></div><div><p>Browse what’s on, choose your tickets and pay securely. Guest checkout is available, so an Accqui account is optional.</p><div className="market-events-head__math"><span>Published ticket price</span><strong>Shown before payment</strong><span>Accqui booking fee</span><strong>£0</strong></div><div className="market-actions"><Link className="market-button market-button--ink" href="#live-events">Browse live events <ArrowRight size={15} aria-hidden /></Link><Link className="market-button market-button--line" href="/auth/signin?next=%2Fapp%2Fevents%2Ftickets">My tickets</Link></div></div></header>
    <section className="market-booking-steps" aria-label="How Accqui event booking works"><article><Search size={20} aria-hidden /><span><b>01</b> Discover</span><p>Search by event, venue, city or date.</p></article><article><Ticket size={20} aria-hidden /><span><b>02</b> Choose</span><p>See the ticket price and live availability.</p></article><article><CreditCard size={20} aria-hidden /><span><b>03</b> Pay</span><p>Use secure guest checkout powered by Stripe.</p></article><article><MailCheck size={20} aria-hidden /><span><b>04</b> Go</span><p>Receive your QR tickets by email.</p></article></section>
    <section className="market-section market-section--catalogue" id="live-events"><div className="market-section__head"><div><span className="market-kicker">On sale now</span><h2>Live events.</h2></div><p>Prices and remaining allocation are shown upfront. Choose tickets and check out as a guest—no account required.</p></div>
      {events === null ? <div className="market-state" role="status"><Ticket size={26} aria-hidden /><h3>Events are taking a moment to load.</h3><p>Nothing inaccurate is shown while the live service is unavailable. Please try again shortly.</p></div> : events.length === 0 ? <div className="market-state"><CalendarX2 size={26} aria-hidden /><h3>No events are on sale right now.</h3><p>New live events will appear here as soon as tickets are published.</p><Link className="market-button market-button--line" href="/rent-rewards">Explore Rent Rewards</Link></div> : <PublicEventsCatalogue events={events} nowIso={new Date().toISOString()} />}
    </section>
    <section className="market-close"><span className="market-kicker">Why pay just to book?</span><h2>The Accqui booking fee is £0.</h2><p>The final cash price is shown before you confirm payment. An account is optional for guest checkout without points. Ticket points are available only where the published event and its checkout explicitly offer them; check its terms and accepted quote.</p><Link className="market-button market-button--mint" href="#live-events">Find an event <ArrowRight size={15} aria-hidden /></Link></section>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/legal">Policy preview</Link><Link href="/refunds">Refund information</Link><Link href="/cookies">Cookie settings</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></div></footer>
  </main>;
}
