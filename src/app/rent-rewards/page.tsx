import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BadgePoundSterling, ShieldCheck, Store, Ticket } from "lucide-react";
import { PartnerShowcase } from "@/components/marketing/PartnerShowcase";
import { Logo } from "@/components/ui/Logo";
import { LEEDS_PARTNER_SHOWCASE, SHOWCASE_OFFER_WINDOW_LABEL, londonToday } from "@/lib/rewards/partner-showcase";

// Dynamic so "Available today" follows the venue's own calendar day.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Rent Rewards and local offers",
  description: "See what Accqui's Leeds partners are offering, open to everyone, and earn rewards on the rent you already pay.",
};

const steps = [
  { icon: BadgePoundSterling, title: "Show one month’s rent", copy: "Add a banking screenshot, receipt or statement, whoever you pay." },
  { icon: ShieldCheck, title: "We confirm the payment", copy: "Points are added only after the payment is confirmed, once per rent month." },
  { icon: Store, title: "Choose a participating place", copy: "See real local partners and current member offers before you join." },
  { icon: Ticket, title: "Use points your way", copy: "Sign in for points costs, complete terms and secure redemption." },
];

export default function RentRewardsLanding() {
  const today = londonToday();

  return <main className="marketplace">
    <nav className="market-nav" aria-label="Accqui Rent Rewards">
      <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
      <div className="market-nav__links"><Link aria-current="page" href="/rent-rewards">Rent rewards</Link><Link href="/events">Events</Link><Link href="/partners">For businesses</Link></div>
      <div className="market-nav__actions"><Link href="/auth/signin?next=/app/discover">Sign in</Link><Link className="market-button market-button--ink" href="/auth/signup?next=/app/rent">Join free</Link></div>
    </nav>

    <header className="market-work-head">
      <div><span className="market-kicker">Accqui Rent Rewards</span><h1>Rent paid.<br />Something back.</h1></div>
      <div><p>Explore where Accqui Points can take you. The Leeds partner offers below are open to everyone, with no account or points needed.</p><div className="market-actions"><Link className="market-button market-button--ink" href="/auth/signup?next=/app/rent">Start earning free <ArrowRight size={15} aria-hidden /></Link><Link className="market-button market-button--line" href="/auth/signin?next=/app/discover">Sign in</Link></div></div>
    </header>

    <section className="market-section market-section--catalogue" id="live-rewards">
      <div className="market-section__head"><div><span className="market-kicker">Participating places</span><h2>Live partners and offers.</h2></div><p>Open to everyone from {SHOWCASE_OFFER_WINDOW_LABEL}. Mention Accqui when you pay; each business confirms which items are included.</p></div>
      <PartnerShowcase partners={LEEDS_PARTNER_SHOWCASE} today={today} />
    </section>

    <section className="market-section"><div className="market-section__head"><div><span className="market-kicker">How it works</span><h2>One clear journey.</h2></div><p>Rent is verified before points are added. Businesses never receive your rent evidence.</p></div><div className="market-steps">{steps.map(({ icon: Icon, title, copy }, index) => <article key={title}><span>0{index + 1}</span><Icon size={22} aria-hidden /><h3>{title}</h3><p>{copy}</p></article>)}</div></section>

    <section className="market-close"><span className="market-kicker">Your rent already leaves your account</span><h2>It might as well bring something back.</h2><p>Join free, verify an eligible rent payment and discover where your points can take you.</p><Link className="market-button market-button--mint" href="/auth/signup?next=/app/rent">Join Accqui free <ArrowRight size={15} aria-hidden /></Link></section>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></div></footer>
  </main>;
}
