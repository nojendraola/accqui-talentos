import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BadgePoundSterling, ShieldCheck, Store, Ticket } from "lucide-react";
import { PartnerShowcase } from "@/components/marketing/PartnerShowcase";
import { ShareLinkButton } from "@/components/marketing/ShareLinkButton";
import { Logo } from "@/components/ui/Logo";
import { LEEDS_PARTNER_SHOWCASE, SHOWCASE_OFFER_WINDOW_LABEL, SHOWCASE_PATH, londonNow } from "@/lib/rewards/partner-showcase";

// Dynamic so "Offer today" and "Open now" follow the venue's own clock.
export const dynamic = "force-dynamic";
const description = "Join Accqui Rewards free. Verify rent before any offer redemption. Standard offers cost zero points; eligible verified rent earns capped points.";
export const metadata: Metadata = {
  title: "Rent Rewards and local offers",
  description,
  openGraph: { title: "Leeds partner offers · Accqui", description, type: "website", url: SHOWCASE_PATH },
  twitter: { card: "summary_large_image", title: "Leeds partner offers · Accqui", description },
};

const steps = [
  { icon: BadgePoundSterling, title: "Submit eligible rent", copy: "Add the requested details and payment evidence for rent you paid yourself, for this month or the previous month. The payment must be made in that rent month. Uploading a document alone is not verification." },
  { icon: ShieldCheck, title: "Automatic verification", copy: "When eligible rent is accepted by the automated check, the points award is confirmed and ready to spend immediately. Rejected or unverified evidence earns no points." },
  { icon: Store, title: "Standard offers: zero points", copy: "Verify rent before any offer redemption. Standard offers need no minimum points balance. Points rewards retain their displayed points costs." },
  { icon: Ticket, title: "Redeem at the till", copy: "Once rent is verified and the offer is eligible, open the offer, tap Redeem, then confirm staff are ready. Show the resulting live confirmation and follow the offer’s terms." },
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
      <div><p>Free membership. Verified rent is required before any offer redemption. Standard offers cost zero points after verification, with no minimum points balance. Browse local places below, then sign in to check each offer’s availability and terms.</p><div className="market-actions"><Link className="market-button market-button--ink" href="/auth/signup?next=/app/rent">Join free <ArrowRight size={15} aria-hidden /></Link><Link className="market-button market-button--line" href="/auth/signin?next=/app/discover">Sign in</Link></div></div>
    </header>

    <section className="market-section market-section--catalogue" id="live-rewards">
      <div className="market-section__head"><div><span className="market-kicker">Participating places</span><h2>Live partners and offers.</h2></div><p>Browse the partner showcase for {SHOWCASE_OFFER_WINDOW_LABEL}. Browsing does not grant redemption access: sign in, verify rent and check the current offer in your Rewards account.</p></div>
      <ol className="market-showcase-steps" aria-label="How to redeem an eligible offer after rent verification">
        <li><b>1</b><span><strong>Open the offer</strong>Check its availability, restrictions and terms in your Rewards account.</span></li>
        <li><b>2</b><span><strong>Tap Redeem</strong>Standard offers cost zero points after verified rent. No minimum points balance is required.</span></li>
        <li><b>3</b><span><strong>Confirm staff are ready</strong>Show the live confirmation returned by the service. No QR code is needed.</span></li>
      </ol>
      <div className="market-showcase-share"><ShareLinkButton path={`${SHOWCASE_PATH}#live-rewards`} title="Leeds partner offers · Accqui" text={`Browse offers at ${LEEDS_PARTNER_SHOWCASE.length} Leeds places. Verified rent is required before any offer redemption; standard offers cost zero points after verification.`} label="Share these offers" /></div>
      <PartnerShowcase partners={LEEDS_PARTNER_SHOWCASE} now={now} />
      <aside className="market-showcase-cta" aria-label="For businesses">
        <div><span>Run a Leeds business?</span><h3>Be where renters decide what’s next.</h3><p>Offer terms and limits are agreed with you before anything goes live.</p></div>
        <Link className="market-button market-button--mint" href="/partners">Become a partner <ArrowRight size={15} aria-hidden /></Link>
      </aside>
    </section>

    <section className="market-section"><div className="market-section__head"><div><span className="market-kicker">How it works</span><h2>One clear journey.</h2></div><p>Earn 1 point for each whole £1 of verified rent, capped at 1,500 points per member per rent month. Accepted awards are confirmed and immediately spendable. Points are not cash or guaranteed cashback. Businesses never receive your rent evidence.</p></div><div className="market-steps">{steps.map(({ icon: Icon, title, copy }, index) => <article key={title}><span>0{index + 1}</span><Icon size={22} aria-hidden /><h3>{title}</h3><p>{copy}</p></article>)}</div></section>

    <section className="market-close"><span className="market-kicker">Your rent already leaves your account</span><h2>It might as well bring something back.</h2><p>Join free, submit eligible rent for automatic verification, then check available offers in your Rewards account. Verified rent is required before any offer redemption; standard offers need zero points, not a minimum balance.</p><Link className="market-button market-button--mint" href="/auth/signup?next=/app/rent">Join Accqui free <ArrowRight size={15} aria-hidden /></Link></section>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/legal">Policy preview</Link><Link href="/cookies">Cookie settings</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></div></footer>
  </main>;
}
