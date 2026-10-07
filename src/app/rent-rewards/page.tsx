import { publicProductHref } from "@/lib/public-navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BadgePoundSterling, ShieldCheck, Store, Ticket } from "lucide-react";
import { PublicRewardsCatalogue } from "@/components/marketing/PublicRewardsCatalogue";
import { CatalogueRefresh } from "@/components/rewards/CatalogueRefresh";
import { ShareLinkButton } from "@/components/marketing/ShareLinkButton";
import { Logo } from "@/components/ui/Logo";
import { listPublicPartners, publicPartnerHref } from "@/lib/rewards/public-catalogue";
import { isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { CLUB_NOT_OPEN, EXISTING_VOUCHER_TERMS, publicOfferReleaseCopy } from "@/lib/rewards/public-offer-release";

// The service reads are no-store; every request observes the published catalogue.
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const result = await listPublicPartners();
  const { description: releaseDescription } = publicOfferReleaseCopy(isRenterClubEnabled());
  const description = result.state === "ready" ? `${result.partners.length} published partners. ${releaseDescription}`
    : result.state === "empty" ? `No partners are published yet. ${releaseDescription}` : "The partner catalogue is temporarily unavailable. Please try again.";
  return { title: "Rent Rewards and local offers", description,
    ...(result.state === "unavailable" ? { robots: { index: false } } : {}),
    openGraph: { title: "Partner offers · Accqui", description, type: "website", url: publicProductHref("rewards", "/rent-rewards") },
    twitter: { card: "summary_large_image", title: "Partner offers · Accqui", description } };
}

const steps = [
  { icon: BadgePoundSterling, title: "Submit eligible rent", copy: "Add the requested details and payment evidence for rent you paid yourself, for this month or the previous month. The payment must be made in that rent month. Uploading a document alone is not verification." },
  { icon: ShieldCheck, title: "Automatic verification", copy: "When eligible rent is accepted by the automated check, the points award is confirmed and ready to spend immediately. Rejected or unverified evidence earns no points." },
  { icon: Store, title: "Standard offers: zero points", copy: "Verify rent before any offer redemption. Standard offers need no minimum points balance. Points rewards retain their displayed points costs." },
  { icon: Ticket, title: "Redeem at the till", copy: "Once rent is verified and the offer is eligible, open the offer, tap Redeem, then confirm staff are ready. Show the resulting live confirmation and follow the offer’s terms." },
];

export default async function RentRewardsLanding() {
  const result = await listPublicPartners();
  const clubEnabled = isRenterClubEnabled();
  const copy = publicOfferReleaseCopy(clubEnabled);
  const visibleSteps = clubEnabled ? steps : [...steps.slice(0, 2),
    { icon: Store, title: "Check available rewards", copy: `${CLUB_NOT_OPEN} Current account rewards retain their exact published points costs and conditions.` },
    { icon: Ticket, title: "Existing voucher terms stay valid", copy: EXISTING_VOUCHER_TERMS }];

  return <main className="marketplace" data-club-redemption={clubEnabled ? "enabled" : "not-open"}>
    <CatalogueRefresh />
    <nav className="market-nav" aria-label="Accqui Rent Rewards">
      <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
      <div className="market-nav__links"><Link aria-current="page" href={publicProductHref("rewards", "/rent-rewards")}>Rent rewards</Link><Link href={publicProductHref("main", "/events")}>Events</Link><Link href={publicProductHref("rewards", "/partners")}>For businesses</Link></div>
      <div className="market-nav__actions"><Link href={publicProductHref("rewards", "/auth/signin?next=/app/discover")}>Sign in</Link><Link className="market-button market-button--ink" href={publicProductHref("rewards", "/auth/signup?next=/app/rent")}>Join free</Link></div>
    </nav>

    <header className="market-work-head">
      <div><span className="market-kicker">Accqui Rent Rewards</span><h1>Rent paid.<br />Something back.</h1></div>
      <div><p>{copy.introduction}</p><div className="market-actions"><Link className="market-button market-button--ink" href={publicProductHref("rewards", "/auth/signup?next=/app/rent")}>Join free <ArrowRight size={15} aria-hidden /></Link><Link className="market-button market-button--line" href={publicProductHref("rewards", "/auth/signin?next=/app/discover")}>Sign in</Link></div></div>
    </header>

    <section className="market-section market-section--catalogue" id="live-rewards">
      <div className="market-section__head"><div><span className="market-kicker">Participating places</span><h2>Live partners and offers.</h2></div><p>Explore the details and offer terms published by each business. {copy.accountCheck}</p></div>
      {clubEnabled ? <ol className="market-showcase-steps" aria-label="How to redeem an eligible offer after rent verification">
        <li><b>1</b><span><strong>Open the offer</strong>Check its availability, restrictions and terms in your Rewards account.</span></li>
        <li><b>2</b><span><strong>Tap Redeem</strong>Standard offers cost zero points after verified rent. No minimum points balance is required.</span></li>
        <li><b>3</b><span><strong>Confirm staff are ready</strong>Show the live confirmation returned by the service. No QR code is needed.</span></li>
      </ol> : <div className="market-state" role="status"><h3>{CLUB_NOT_OPEN}</h3><p>{EXISTING_VOUCHER_TERMS} Check available account rewards and their exact conditions before use.</p></div>}
      {result.state === "ready" ? <>
        <div className="market-showcase-share"><ShareLinkButton path={publicProductHref("rewards", "/rent-rewards#live-rewards")} title="Partner offers · Accqui" text={`Browse ${result.partners.length} published partners. ${copy.share}`} label="Share these offers" /></div>
        <PublicRewardsCatalogue catalogue={{ partners: result.partners, offers: result.partners.flatMap((partner) => partner.offers) }}
          partnerHrefs={Object.fromEntries(result.partners.map((partner) => [partner.id, publicProductHref("rewards", publicPartnerHref(partner))]))}
          offerHrefs={Object.fromEntries(result.partners.flatMap((partner) => partner.offers.map((offer) => [offer.id, publicProductHref("rewards", `/auth/signin?next=${encodeURIComponent(`/app/offer/${offer.id}`)}`)])))} />
      </> : <div className="market-state" role="status" data-catalogue-state={result.state}>
        <h3>{result.state === "empty" ? "No partners are published yet." : "The partner catalogue is temporarily unavailable."}</h3>
        <p>{result.state === "empty" ? "Partners and offers will appear here when they are published." : "We could not load the current partners and offers. Please try again."}</p>
        <a className="market-button market-button--line" href={publicProductHref("rewards", "/rent-rewards#live-rewards")}>Try again <ArrowRight size={15} aria-hidden /></a>
      </div>}
      <aside className="market-showcase-cta" aria-label="For businesses">
        <div><span>Run a local business?</span><h3>Be where renters decide what’s next.</h3><p>Offer terms and limits are agreed with you before anything goes live.</p></div>
        <Link className="market-button market-button--mint" href={publicProductHref("rewards", "/partners")}>Become a partner <ArrowRight size={15} aria-hidden /></Link>
      </aside>
    </section>

    <section className="market-section"><div className="market-section__head"><div><span className="market-kicker">How it works</span><h2>One clear journey.</h2></div><p>Earn 1 point for each whole £1 of verified rent, capped at 1,500 points per member per rent month. Accepted awards are confirmed and immediately spendable. {clubEnabled ? null : "Published earning limits and enabled rewards apply; check your account. "}Points are not cash or guaranteed cashback. Businesses never receive your rent evidence.</p></div><div className="market-steps">{visibleSteps.map(({ icon: Icon, title, copy }, index) => <article key={title}><span>0{index + 1}</span><Icon size={22} aria-hidden /><h3>{title}</h3><p>{copy}</p></article>)}</div></section>

    <section className="market-close"><span className="market-kicker">Your rent already leaves your account</span><h2>It might as well bring something back.</h2><p>{copy.close}</p><Link className="market-button market-button--mint" href={publicProductHref("rewards", "/auth/signup?next=/app/rent")}>Join Accqui free <ArrowRight size={15} aria-hidden /></Link></section>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/legal">Policy preview</Link><Link href="/cookies">Cookie settings</Link><Link href="/support">Support</Link><Link href={publicProductHref("rewards", "/partners")}>For businesses</Link></div></footer>
  </main>;
}
