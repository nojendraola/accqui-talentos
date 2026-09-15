import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3, Repeat2, ScanLine } from "lucide-react";
import { Logo } from "@/components/ui/Logo";

export const metadata: Metadata = {
  title: "Become an Accqui partner",
  description: "Bring in new local customers and turn first visits into repeat visits with transparent, merchant-funded Accqui rewards.",
};

export default function PartnersPage() {
  return (
    <main className="partner-public">
      <nav className="partner-public__nav" aria-label="Partner navigation">
        <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
        <div><Link href="#how">How it works</Link><Link href="/auth/signin?next=/partners/portal">Partner sign in</Link><Link className="partner-public__cta" href="mailto:partners@accqui.com?subject=Become%20an%20Accqui%20partner">Join the launch</Link></div>
      </nav>
      <section className="partner-public__hero">
        <div className="partner-public__hero-copy">
          <span>Accqui for local businesses</span>
          <h1>New customers. More reasons to come back.</h1>
          <p>We introduce your business to renters already looking for their next favourite place, then help turn a first visit into a lasting local habit.</p>
          <div className="partner-public__hero-actions"><Link href="mailto:partners@accqui.com?subject=Accqui%20launch%20partner">Apply free</Link><Link href="/partners/portal">Explore the portal</Link></div>
        </div>
        <div className="partner-public__visual" aria-label="Example partner performance dashboard">
          <div className="partner-public__visual-head"><span>GREEN ROOM KITCHEN</span><span>LAST 30 DAYS</span></div>
          <h2>People came back.</h2>
          <p>Your return journey brought 38 customers in for another visit.</p>
          <div className="partner-public__visual-grid"><div><strong>124</strong><span>VERIFIED VISITS</span></div><div><strong>38</strong><span>RETURN VISITS</span></div><div><strong>31%</strong><span>RETURN RATE</span></div></div>
        </div>
      </section>
      <div className="partner-public__band">Free promotion to renters who want to discover locally.</div>
      <section className="partner-public__section" id="how">
        <div className="partner-public__section-head"><span>Made for neighbourhood growth</span><h2>Simple for staff. Useful for your business.</h2><p>You control the offer, budget and dates. Accqui handles member discovery, journey progress and an auditable points trail.</p></div>
        <div className="partner-public__benefits">
          <article><span><BarChart3 size={22} /></span><h3>Reach new locals</h3><p>Appear in discovery by area, category and relevance. Organic ranking is never secretly sold.</p></article>
          <article><span><Repeat2 size={22} /></span><h3>Increase return visits</h3><p>Create a clear journey such as “visit three times in 30 days” with a funded completion reward.</p></article>
          <article><span><ScanLine size={22} /></span><h3>Validate in seconds</h3><p>Staff enter a short member code. No point-of-sale integration is required for launch.</p></article>
        </div>
      </section>
      <section className="partner-public__section">
        <div className="partner-public__section-head"><span>The launch model</span><h2>Transparent economics from day one.</h2></div>
        <div className="partner-public__model">
          <article><span>01</span><h3>Free listing</h3><p>Your approved profile, branches and standard member offer appear without a listing fee.</p></article>
          <article><span>02</span><h3>You fund your offer</h3><p>You choose the discount or benefit and the hard limits that protect your margin.</p></article>
          <article><span>03</span><h3>Points are controlled</h3><p>Any campaign points are reserved against an agreed fund before the journey goes live.</p></article>
          <article><span>04</span><h3>You see outcomes</h3><p>Measure verified visits and return behaviour—not private member identities or unrelated activity.</p></article>
        </div>
      </section>
      <section className="partner-public__close"><h2>Become one of Accqui’s first local partners.</h2><p>Launch onboarding is personal, free and designed to take less than 20 minutes.</p><Link href="mailto:partners@accqui.com?subject=Accqui%20launch%20partner">Start your application</Link></section>
    </main>
  );
}
