import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { BarChart3, Repeat2, ScanLine } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";

export const metadata: Metadata = {
  title: "Become an Accqui partner",
  description: "Reach renters looking for local places, with transparent, business-funded Accqui Rewards offers and one-time vouchers.",
};

export default async function PartnersPage() {
  await connection();
  const eventsEnabled = isEventsSurfaceEnabled();

  return (
    <div className="dsgn-play partner-public">
      <a href="#main" className="play-skip">Skip to content</a>
      <nav className="partner-public__nav" aria-label="Partner navigation">
        <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
        <div><Link href="/rent-rewards">Rent Rewards</Link><Link href="/discover">Discover</Link>{eventsEnabled && <Link href="/events">Events</Link>}<Link href="#how">How it works</Link><Link href="/auth/signin?next=/partners/portal">Partner sign in</Link><Link className="partner-public__cta" href="mailto:partners@accqui.com?subject=Become%20an%20Accqui%20partner">Join the launch</Link></div>
      </nav>
      <main id="main" tabIndex={-1}>
        <section className="partner-public__hero">
        <div className="partner-public__hero-copy">
          <span>Accqui for local businesses</span>
          <h1>New customers. More reasons to come back.</h1>
          <p>We introduce your business to renters already looking for their next favourite place, then help turn a first visit into a lasting local habit.</p>
          <div className="partner-public__hero-actions"><Link href="mailto:partners@accqui.com?subject=Accqui%20launch%20partner">Apply free</Link><Link href="/partners/portal">Explore the portal</Link></div>
        </div>
        <div className="partner-public__visual" aria-label="What your business dashboard shows">
          <div className="partner-public__visual-head"><span>YOUR BUSINESS DASHBOARD</span><span>LAST 30 DAYS</span></div>
          <h2>See what renters do.</h2>
          <p>Profile views, offer views, reserved vouchers and redeemed vouchers—as totals, never as named customers.</p>
          <div className="partner-public__visual-grid"><div><strong>Views</strong><span>PROFILE &amp; OFFERS</span></div><div><strong>Reserved</strong><span>VOUCHERS</span></div><div><strong>Redeemed</strong><span>AT YOUR TILL</span></div></div>
        </div>
        </section>
        <div className="partner-public__band">Free promotion to renters who want to discover locally.</div>
        <section className="partner-public__section" id="how">
        <div className="partner-public__section-head"><span>Made for neighbourhood growth</span><h2>Simple for staff. Useful for your business.</h2><p>You control the offer, limits and dates. Accqui handles renter discovery, one-time vouchers and an auditable points trail.</p></div>
        <div className="partner-public__benefits">
          <article><span><BarChart3 size={22} /></span><h3>Reach new locals</h3><p>Appear in discovery by area, category and relevance. Organic ranking is never secretly sold.</p></article>
          <article><span><Repeat2 size={22} /></span><h3>Offers you control</h3><p>Choose the reward, points cost, dates, limits and terms. Pause it any time from your dashboard.</p></article>
          <article><span><ScanLine size={22} /></span><h3>Validate in seconds</h3><p>Staff enter the customer’s one-time voucher code. It works once and can’t be reused. No point-of-sale integration needed.</p></article>
        </div>
        </section>
        <section className="partner-public__section">
        <div className="partner-public__section-head"><span>The launch model</span><h2>Transparent economics from day one.</h2></div>
        <div className="partner-public__model">
          <article><span>01</span><h3>Free listing</h3><p>Your approved profile, branches and standard member offer appear without a listing fee.</p></article>
          <article><span>02</span><h3>You fund your offer</h3><p>You choose the discount or benefit and the hard limits that protect your margin.</p></article>
          <article><span>03</span><h3>Funding is agreed first</h3><p>Accqui records who funds each offer before it can go live, so there are no surprises.</p></article>
          <article><span>04</span><h3>You see outcomes</h3><p>Measure views, reservations and redemptions—never private customer identities or unrelated activity.</p></article>
        </div>
        </section>
        <section className="partner-public__close"><h2>Become one of Accqui’s first local partners.</h2><p>Launch onboarding is personal, free and designed to take less than 20 minutes.</p><Link href="mailto:partners@accqui.com?subject=Accqui%20launch%20partner">Start your application</Link></section>
      </main>
      <footer className="renter-landing__footer"><Link href="/">Home</Link><Link href="/rent-rewards">Rent Rewards</Link><Link href="/discover">Discover</Link>{eventsEnabled && <Link href="/events">Events</Link>}<Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link></footer>
    </div>
  );
}
