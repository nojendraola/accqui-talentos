import { publicProductHref } from "@/lib/public-navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { Archivo } from "next/font/google";
import { ArrowRight, BarChart3, Building2, CalendarDays, Check, MapPin, ScanLine, SlidersHorizontal, Ticket } from "lucide-react";
import { Logo } from "@/components/ui/Logo";

const archivo = Archivo({ subsets: ["latin"], display: "swap", variable: "--font-accqui-partner" });

export const metadata: Metadata = {
  title: "Accqui for business",
  description: "Reach renters through transparent local rewards and event experiences, with practical tools for profiles, offers, locations and validation.",
};

export default function PartnersPage() {
  return <main className={`partner-public partner-world ${archivo.variable}`}>
    <nav className="pw-nav" aria-label="Partner navigation">
      <Logo variant="wordmark" tone="paper" size="lg" href="/" ariaLabel="Accqui home" />
      <div className="pw-nav__links"><a href="#who">Who it’s for</a><a href="#portal">Partner portal</a><a href="#how">How it works</a></div>
      <div className="pw-nav__actions"><Link href={publicProductHref("rewards", "/auth/signin?next=/partners/portal")}>Partner sign in</Link><a className="pw-button pw-button--mint" href="mailto:partners@accqui.com?subject=Accqui%20partner%20enquiry">Talk to Accqui <ArrowRight size={16} /></a></div>
    </nav>

    <section className="pw-hero">
      <div className="pw-hero__copy">
        <p className="pw-eyebrow"><span /> Accqui for business</p>
        <h1>Be where renters decide <span>what’s next.</span></h1>
        <p className="pw-hero__lede">Help renters discover your business through approved local offers in the Accqui app. Event organisers can explore a separate ticketing partnership.</p>
        <div className="pw-actions"><a className="pw-button pw-button--mint" href="mailto:partners@accqui.com?subject=Accqui%20partner%20enquiry">Become a partner <ArrowRight size={17} /></a><Link className="pw-button pw-button--ghost" href={publicProductHref("rewards", "/partners/portal")}>Open partner portal</Link></div>
        <p className="pw-assurance"><Check size={15} /> Offer funding and limits agreed before anything goes live.</p>
      </div>
      <div className="pw-stage" aria-label="Illustration of the Accqui business portal">
        <div className="pw-orbit pw-orbit--one" /><div className="pw-orbit pw-orbit--two" />
        <article className="pw-dashboard"><header><span>PARTNER WORKSPACE</span><i>ILLUSTRATIVE PREVIEW</i></header><div className="pw-dashboard__body"><div className="pw-dashboard__sidebar"><b>Overview</b><span>Business profile</span><span>Offers</span><span>Locations</span><span>Validate reward</span></div><div className="pw-dashboard__main"><small>YOUR BUSINESS</small><h2>Ready for discovery.</h2><div className="pw-dashboard__metrics"><span>Profile views</span><span>Reservations</span><span>Redemptions</span></div><div className="pw-dashboard__chart" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><i /></div></div></div></article>
        <div className="pw-float pw-float--offer"><SlidersHorizontal size={16} /><span>OFFER CONTROL</span><strong>Your terms. Your limits.</strong></div>
        <div className="pw-float pw-float--validation"><ScanLine size={16} /><span>PLANNED CHECKOUT</span><strong>App code. Staff checkout.</strong></div>
      </div>
    </section>

    <section className="pw-principles" aria-label="Partner principles"><p>Clear customer proposition.</p><p>Terms agreed before launch.</p><p>Outcome totals—not named activity.</p></section>

    <section className="pw-section" id="who">
      <div className="pw-section__head"><p className="pw-eyebrow">Two ways to take part</p><h2>Different businesses need different journeys.</h2><p>Accqui does not squeeze local rewards and ticketed events into one generic partner programme.</p></div>
      <div className="pw-audiences">
        <article className="pw-audience pw-audience--local"><div className="pw-audience__number">01</div><MapPin size={25} /><p>Local businesses</p><h3>Turn renter discovery into real visits.</h3><ul><li>Control the offer, dates and limits</li><li>Publish approved locations and customer terms</li><li>Use app codes for planned staff checkout, without till integration</li></ul><a href="mailto:partners@accqui.com?subject=Accqui%20local%20business%20partner">Discuss local rewards <ArrowRight size={16} /></a></article>
        <article className="pw-audience pw-audience--events"><div className="pw-audience__number">02</div><Ticket size={25} /><p>Event organisers</p><h3>Sell the ticket. Lose the booking-fee friction.</h3><ul><li>Show the important price before confirmation</li><li>Allow eligible points to reduce ticket cost</li><li>Keep the £0 Accqui booking-fee promise clear</li></ul><a href="mailto:partners@accqui.com?subject=Accqui%20events%20partner">Discuss Accqui Events <ArrowRight size={16} /></a></article>
      </div>
    </section>

    <section className="pw-portal" id="portal">
      <div className="pw-portal__copy"><p className="pw-eyebrow">The partner portal</p><h2>Useful on Monday morning—not just in a pitch deck.</h2><p>Manage published business details, offers and locations on the web. Customer registration, rent verification, membership and credit belong in the Accqui app.</p><p>The new credit checkout is pending launch. Your business funds its approved discount, with eligibility and allocation limits agreed before use. Existing issued vouchers keep their applicable terms.</p><Link className="pw-button pw-button--ink" href={publicProductHref("rewards", "/partners/portal")}>Open the secure portal <ArrowRight size={17} /></Link></div>
      <div className="pw-portal__grid"><article><Building2 size={20} /><span>01</span><h3>Business profile</h3><p>Maintain the approved name, category, description and discovery tags.</p></article><article><SlidersHorizontal size={20} /><span>02</span><h3>Offers</h3><p>Create drafts, agree funding, publish and pause within defined limits.</p></article><article><MapPin size={20} /><span>03</span><h3>Locations</h3><p>Keep branches, opening hours and discovery visibility accurate.</p></article><article><ScanLine size={20} /><span>04</span><h3>Planned staff checkout</h3><p>Scan or enter the app code, enter the qualifying purchase and show the saving before payment. Confirm payment to your business to complete the purchase and record the saving.</p></article></div>
    </section>

    <section className="pw-section pw-how" id="how"><div className="pw-section__head"><p className="pw-eyebrow">A considered launch model</p><h2>Simple enough to run. Clear enough to trust.</h2></div><ol><li><span><CalendarDays size={20} /></span><small>01</small><h3>Agree the experience</h3><p>Define eligibility, customer terms, dates and hard operational limits.</p></li><li><span><Building2 size={20} /></span><small>02</small><h3>Publish transparently</h3><p>Approved profiles, offers or events show what matters before commitment.</p></li><li><span><BarChart3 size={20} /></span><small>03</small><h3>Measure the outcome</h3><p>See agreed totals such as views, reservations and validated redemptions.</p></li></ol></section>

    <section className="pw-guardrails"><div><p className="pw-eyebrow">What we will not blur</p><h2>Useful growth should still feel fair.</h2></div><ul><li><strong>No invented reach.</strong><span>We will not promise customer numbers before they exist.</span></li><li><strong>No hidden economics.</strong><span>Funding, dates and limits are agreed before publication.</span></li><li><strong>No private rent evidence.</strong><span>Rent evidence is never shown to participating businesses.</span></li></ul></section>

    <section className="pw-close"><p className="pw-eyebrow">Partner with Accqui</p><h2>Bring renters a reason to choose you.</h2><p>Tell us whether you run a local business or organise events. We’ll discuss the right launch path.</p><div className="pw-actions"><a className="pw-button pw-button--mint" href="mailto:partners@accqui.com?subject=Accqui%20partner%20enquiry">Start the conversation <ArrowRight size={17} /></a><Link className="pw-button pw-button--ghost" href={publicProductHref("rewards", "/partners/portal")}>Open secure portal</Link></div></section>

    <footer className="pw-footer"><Logo variant="wordmark" tone="paper" size="lg" ariaLabel="Accqui home" /><p>More from rent. More for everyone around it.</p><div><Link href="/">For renters</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/legal">Policy preview</Link><Link href="/cookies">Cookie settings</Link><a href="mailto:partners@accqui.com">partners@accqui.com</a></div></footer>
  </main>;
}
