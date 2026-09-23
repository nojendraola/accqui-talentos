import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BadgePoundSterling, LockKeyhole, MapPin, ShieldCheck, Store, Ticket } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { getRewardsViewModel, type RewardsViewModel } from "@/lib/rewards/view-model";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Rent Rewards and local offers",
  description: "Earn confirmed Accqui Points from eligible rent payments, then discover participating local partners and live member offers.",
};

const steps = [
  { icon: BadgePoundSterling, title: "Show one month’s rent", copy: "Add a banking screenshot, receipt or statement, whoever you pay." },
  { icon: ShieldCheck, title: "We confirm the payment", copy: "Points are added only after the payment is confirmed, once per rent month." },
  { icon: Store, title: "Find a participating place", copy: "Browse live partners and member offers in your Accqui account." },
  { icon: Ticket, title: "Use points your way", copy: "Choose a local reward or put points towards an eligible event ticket." },
];

function Catalogue({ rewards }: { rewards: RewardsViewModel }) {
  if (rewards.mode === "unavailable") return (
    <div className="market-state" role="status"><Store size={26} aria-hidden /><h3>Today’s offers are taking a moment to load.</h3><p>Your account is available. Open the portal to try the live catalogue again.</p><Link className="market-button market-button--ink" href="/app/discover">Open rewards portal</Link></div>
  );
  if (!rewards.partners.length) return (
    <div className="market-state"><Store size={26} aria-hidden /><h3>No participating places are live right now.</h3><p>New partners and offers will appear here as soon as they are published.</p><Link className="market-button market-button--ink" href="/app">Go to my account</Link></div>
  );
  return <div className="market-partner-grid" data-catalogue-state="live">{rewards.partners.map((partner) => {
    const offers = rewards.offers.filter((offer) => offer.partnerId === partner.slug);
    return <article className="market-partner-card" key={partner.slug}>
      <div className="market-partner-card__top" style={{ backgroundColor: partner.tint }}><span>{partner.category}</span><Store size={24} aria-hidden /></div>
      <div className="market-partner-card__body"><div><h3>{partner.name}</h3><p className="market-location"><MapPin size={14} aria-hidden /> {partner.area}</p><p>{partner.detail}</p></div>
        <div className="market-offer-list">{offers.length ? offers.map((offer) => <div key={offer.id}><span>Live member offer</span><strong>{offer.title}</strong><p>{offer.description}</p><Link href={`/app/offer/${offer.id}`}>View full offer <ArrowRight size={14} aria-hidden /></Link></div>) : <div className="market-offer-list__quiet"><span>Partner live</span><strong>No offer published today</strong><p>Follow this partner in the portal and check back for new rewards.</p></div>}</div>
        <Link className="market-partner-card__link" href={`/app/partner/${partner.slug}`}>Open {partner.name} in the portal <ArrowRight size={15} aria-hidden /></Link>
      </div>
    </article>;
  })}</div>;
}

export default async function RentRewardsLanding() {
  let signedIn = false;
  try { signedIn = (await currentBrowserIdentity()).ok; } catch { /* keep public page available */ }
  const rewards = signedIn ? await getRewardsViewModel() : null;
  return <main className="marketplace">
    <nav className="market-nav" aria-label="Accqui Rent Rewards"><Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" /><div className="market-nav__links"><Link aria-current="page" href="/rent-rewards">Rent rewards</Link><Link href="/events">Events</Link><Link href="/partners">For businesses</Link></div><div className="market-nav__actions"><Link href="/auth/signin?next=/rent-rewards">Sign in</Link><Link className="market-button market-button--ink" href="/auth/signup?next=/rent-rewards">Join free</Link></div></nav>
    <section className="market-hero"><div><span className="market-kicker">Accqui Rent Rewards</span><h1>Rent paid.<br />Something back.</h1><p>Earn confirmed Accqui Points from eligible rent payments, then use them with participating local businesses or towards event tickets.</p><div className="market-actions"><Link className="market-button market-button--ink" href="/auth/signup?next=/rent-rewards">Start earning free <ArrowRight size={15} aria-hidden /></Link><Link className="market-button market-button--line" href="#live-rewards">Explore rewards</Link></div><p className="market-proof"><ShieldCheck size={15} aria-hidden /> Free to join. Points are added only after your rent payment is confirmed.</p></div>
      <div className="market-hero__receipt" aria-label="An example of how rent becomes rewards"><span>MONTHLY RENT</span><strong>Payment confirmed</strong><div><span>Rent payment</span><b>✓</b></div><div><span>Accqui Points</span><b>Added</b></div><div><span>Next</span><b>Choose a reward</b></div><small>Example journey. Your points appear after verification.</small></div>
    </section>
    <section className="market-section" id="live-rewards"><div className="market-section__head"><div><span className="market-kicker">Participating places</span><h2>Live partners and offers.</h2></div><p>Partner names and offer headlines are for discovery. Points costs, complete terms and redemption controls stay in your secure account.</p></div>
      {signedIn && rewards ? <Catalogue rewards={rewards} /> : <div className="market-gate"><div className="market-gate__icon"><LockKeyhole size={25} aria-hidden /></div><div><span>Member catalogue</span><h3>Sign in to see who is live today.</h3><p>We keep points prices, complete offer terms and redemption inside your account. Nothing can be claimed from this public page.</p></div><div className="market-actions"><Link className="market-button market-button--ink" href="/auth/signin?next=/rent-rewards">Sign in to browse</Link><Link className="market-button market-button--line" href="/auth/signup?next=/rent-rewards">Create account</Link></div></div>}
    </section>
    <section className="market-section"><div className="market-section__head"><div><span className="market-kicker">How it works</span><h2>One clear journey.</h2></div></div><div className="market-steps">{steps.map(({ icon: Icon, title, copy }, i) => <article key={title}><span>0{i + 1}</span><Icon size={22} aria-hidden /><h3>{title}</h3><p>{copy}</p></article>)}</div></section>
    <section className="market-close"><span className="market-kicker">Your rent already leaves your account</span><h2>It might as well bring something back.</h2><p>Join free, verify an eligible rent payment and discover where your points can take you.</p><Link className="market-button market-button--mint" href="/auth/signup?next=/rent-rewards">Join Accqui free <ArrowRight size={15} aria-hidden /></Link></section>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></div></footer>
  </main>;
}
