import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BadgePoundSterling, ShieldCheck, Store, Ticket } from "lucide-react";
import { PartnerShowcase } from "@/components/marketing/PartnerShowcase";
import { OfferSteps } from "@/components/marketing/PartnerShowcaseParts";
import { ShareLinkButton } from "@/components/marketing/ShareLinkButton";
import { Logo } from "@/components/ui/Logo";
import { LEEDS_PARTNER_SHOWCASE, SHOWCASE_OFFER_WINDOW_LABEL, SHOWCASE_PATH, londonNow } from "@/lib/rewards/partner-showcase";

// Dynamic so "Offer today" and "Open now" follow the venue's own clock.
export const dynamic = "force-dynamic";
const description = "See what Accqui's Leeds partners are offering, open to everyone, and earn rewards on the rent you already pay.";
export const metadata: Metadata = {
  title: "Rent Rewards and local offers",
  description,
  openGraph: { title: "Leeds partner offers · Accqui", description, type: "website", url: SHOWCASE_PATH },
  twitter: { card: "summary_large_image", title: "Leeds partner offers · Accqui", description },
};

const steps = [
  { icon: BadgePoundSterling, title: "Show one month’s rent", copy: "Add a banking screenshot, receipt or statement, whoever you pay." },
  { icon: ShieldCheck, title: "We confirm the payment", copy: "Points are added only after the payment is confirmed, once per rent month." },
  { icon: Store, title: "Choose a participating place", copy: "See real local partners and current member offers before you join." },
  { icon: Ticket, title: "Use points your way", copy: "Sign in for points costs, complete terms and secure redemption." },
];

export default function RentRewardsLanding() {
  const now = londonNow();

  return <main className="marketplace">
    <nav className="market-nav" aria-label="Accqui Rent Rewards">
      <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
      <div className="market-nav__links"><Link aria-current="page" href="/rent-rewards">Rent rewards</Link><Link href="/events">Events</Link><Link href="/partners">For businesses</Link></div>
      <div className="market-nav__actions"><Link href="/auth/signin?next=/app/discover">Sign in</Link><Link className="market-button market-button--ink" href="/auth/signup?next=/app/rent">Join free</Link></div>
    </nav>

    <header className="market-work-head">
      <div><span className="market-kicker">Accqui Rent Rewards</span><h1>Rent paid.<br />Something back.</h1></div>
      <div><p>Explore where Accqui Points can take you. The Leeds partner offers below are open to everyone, with no account or points needed. Rent checks open soon.</p><div className="market-actions"><Link className="market-button market-button--ink" href="/auth/signup?next=/app/rent">Join free <ArrowRight size={15} aria-hidden /></Link><Link className="market-button market-button--line" href="/auth/signin?next=/app/discover">Sign in</Link></div></div>
    </header>

    <section className="market-section market-section--catalogue" id="live-rewards">
      <div className="market-section__head"><div><span className="market-kicker">Participating places</span><h2>Live partners and offers.</h2></div><p>Open to everyone from {SHOWCASE_OFFER_WINDOW_LABEL}. Mention Accqui when you pay; each business confirms which items are included.</p></div>
      <OfferSteps />
      <div className="market-showcase-share"><ShareLinkButton path={`${SHOWCASE_PATH}#live-rewards`} title="Leeds partner offers · Accqui" text={`Open offers at ${LEEDS_PARTNER_SHOWCASE.length} Leeds places. Mention Accqui when you pay.`} label="Share these offers" /></div>
      <PartnerShowcase partners={LEEDS_PARTNER_SHOWCASE} now={now} />
      <aside className="market-showcase-cta" aria-label="For businesses">
        <div><span>Run a Leeds business?</span><h3>Be where renters decide what’s next.</h3><p>Offer terms and limits are agreed with you before anything goes live.</p></div>
        <Link className="market-button market-button--mint" href="/partners">Become a partner <ArrowRight size={15} aria-hidden /></Link>
      </aside>
    </section>

    <section className="market-section"><div className="market-section__head"><div><span className="market-kicker">How it works</span><h2>One clear journey.</h2></div><p>Rent is verified before points are added. Businesses never receive your rent evidence.</p></div><div className="market-steps">{steps.map(({ icon: Icon, title, copy }, index) => <article key={title}><span>0{index + 1}</span><Icon size={22} aria-hidden /><h3>{title}</h3><p>{copy}</p></article>)}</div></section>

    <section className="market-close"><span className="market-kicker">Your rent already leaves your account</span><h2>It might as well bring something back.</h2><p>Join free today. Rent checks open soon, and the partner offers above are open to everyone now.</p><Link className="market-button market-button--mint" href="/auth/signup?next=/app/rent">Join Accqui free <ArrowRight size={15} aria-hidden /></Link></section>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></div></footer>
  </main>;
}
