import { publicProductHref } from "@/lib/public-navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { PublicLocationDetails, PublicOfferList, PublicPartnerHeading, PublicPartnerTags } from "@/components/marketing/PublicRewardsCatalogue";
import { PublicRewardsNav } from "@/components/marketing/PublicRewardsNav";
import { CatalogueRefresh } from "@/components/rewards/CatalogueRefresh";
import { ShareLinkButton } from "@/components/marketing/ShareLinkButton";
import { Logo } from "@/components/ui/Logo";
import { getPublicPartner, publicPartnerHref } from "@/lib/rewards/public-catalogue";
import { isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { CLUB_NOT_OPEN, EXISTING_VOUCHER_TERMS, publicOfferReleaseCopy } from "@/lib/rewards/public-offer-release";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ partnerId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const result = await getPublicPartner((await params).partnerId);
  if (result.state !== "ready") {
    const title = result.state === "unavailable" ? "Partner details temporarily unavailable" : "Partner no longer available";
    const description = result.state === "unavailable" ? "We could not load the current partner details. Please try again." : "This partner is not in the published catalogue. Browse the current partners and offers.";
    return { title, description, robots: { index: false, follow: true }, openGraph: { title, description }, twitter: { title, description } };
  }
  const { partner } = result;
  const headline = partner.offers.map((offer) => offer.title).join(" · ");
  const title = headline ? `${partner.name}: ${headline}` : partner.name;
  const description = `${partner.description || `${partner.name} · ${partner.category}`}. ${publicOfferReleaseCopy(isRenterClubEnabled()).partnerMetadata}`;
  const path = publicProductHref("rewards", publicPartnerHref(partner));
  return {
    title, description, alternates: { canonical: path },
    openGraph: { title: `${title} · Accqui`, description, type: "website", url: path },
    twitter: { card: "summary_large_image", title: `${title} · Accqui`, description },
  };
}

export default async function PublicPartnerPage({ params }: Props) {
  const { partnerId } = await params;
  const result = await getPublicPartner(partnerId);
  const clubEnabled = isRenterClubEnabled();
  const releaseCopy = publicOfferReleaseCopy(clubEnabled);
  // A source alias is accepted only when the service resolves it to a published
  // record. All canonical, share and account links use that record's UUID.
  if (result.state === "ready" && partnerId !== result.partner.id) redirect(publicProductHref("rewards", publicPartnerHref(result.partner)));
  const partner = result.state === "ready" ? result.partner : undefined;
  const offerHrefs = Object.fromEntries((partner?.offers ?? []).map((offer) => [offer.id, publicProductHref("rewards", `/auth/signin?next=${encodeURIComponent(`/app/offer/${offer.id}`)}`)]));
  const memberHref = publicProductHref("rewards", partner ? `/auth/signin?next=${encodeURIComponent(`/app/partner/${partner.id}`)}` : "/auth/signin?next=/app/discover");

  return <main className="marketplace market-rewards-simple" data-club-redemption={clubEnabled ? "enabled" : "not-open"}>
    <CatalogueRefresh />
    <PublicRewardsNav memberHref={memberHref} joinHref={publicProductHref("rewards", partner ? `/auth/signup?next=${encodeURIComponent(`/app/partner/${partner.id}`)}` : "/auth/signup?next=/app/rent")} />
    <div className="market-partner-page">
      <Link className="market-partner-back" href={publicProductHref("rewards", "/rent-rewards#live-rewards")}><ArrowLeft size={15} aria-hidden /> All partners and offers</Link>
      {partner ? <>
        <article className="market-partner-hero" style={{ overflowWrap: "anywhere" }}>
          <PublicPartnerHeading partner={partner} />
          <div className="market-partner-hero__body">
            <section className="market-partner-offers" aria-label="Published business details and offers">
              <PublicOfferList offers={partner.offers} offerHrefs={offerHrefs} detailed />
              <p className="market-partner-note">{clubEnabled ? <><b>Verified rent is required before any offer redemption.</b> Standard offers then cost zero points. Points rewards keep their displayed cost.</> : <><b>{CLUB_NOT_OPEN}</b> {EXISTING_VOUCHER_TERMS}</>}</p>
              {partner.description || partner.tags?.length ? <details className="market-disclosure"><summary>About {partner.name}</summary>{partner.description ? <p style={{ whiteSpace: "pre-wrap" }}>{partner.description}</p> : null}<PublicPartnerTags partner={partner} /></details> : null}
              <div className="market-showcase-share"><ShareLinkButton path={publicProductHref("rewards", publicPartnerHref(partner))} title={partner.name} text={`${partner.offers.map((offer) => offer.title).join(" · ") || partner.description || partner.category}. ${releaseCopy.partnerShare}`} /></div>
            </section>
            <div className="market-partner-details">{partner.locations.length ? partner.locations.map((location, index) => <PublicLocationDetails key={location.id ?? `${location.name}-${index}`} location={location} />) : <div><h2>Locations and opening hours</h2><p className="market-partner-note">Location details and opening hours are not published. Check with the business before you travel.</p></div>}</div>
          </div>
        </article>
        <details className="market-disclosure market-partner-section"><summary>How to use an offer</summary>
          <ol className="market-showcase-steps">
            <li><b>1</b><span><strong>Check the published details</strong>Read the offer’s exact terms and the business’s hours before you travel.</span></li>
            <li><b>2</b><span><strong>{clubEnabled ? "Sign in and verify rent" : "Check current availability"}</strong>{releaseCopy.accountCheck}</span></li>
            <li><b>3</b><span><strong>{clubEnabled ? "Redeem while staff are ready" : "Keep your existing voucher"}</strong>{clubEnabled ? "Open the current offer, tap Redeem and confirm staff are ready. Show the live confirmation before paying normally." : EXISTING_VOUCHER_TERMS}</span></li>
          </ol>
        </details>
      </> : <section className="market-state" role="status" data-catalogue-state={result.state}>
        <h1 style={{ fontSize: "clamp(28px, 5vw, 44px)", lineHeight: 1.1 }}>{result.state === "unavailable" ? "Partner details are temporarily unavailable." : "This partner is no longer available."}</h1>
        <p>{result.state === "unavailable" ? "We could not load the current partner details and offers. Please try again." : "This link does not point to a currently published partner. Explore the current catalogue for places and offers."}</p>
        <div className="market-actions">{result.state === "unavailable" ? <a className="market-button market-button--ink" href={publicProductHref("rewards", `/rent-rewards/partners/${encodeURIComponent(partnerId)}`)}>Try again <ArrowRight size={15} aria-hidden /></a> : null}<Link className="market-button market-button--line" href={publicProductHref("rewards", "/rent-rewards#live-rewards")}>Browse current partners</Link></div>
      </section>}
    </div>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link><Link href={publicProductHref("rewards", "/partners")}>For businesses</Link></div></footer>
  </main>;
}
