import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowUpRight, BarChart3 } from "lucide-react";
import { OfferList, OfferSteps, OpenStatusBadge, PartnerLogo, ServiceBadges } from "@/components/marketing/PartnerShowcaseParts";
import { ShareLinkButton } from "@/components/marketing/ShareLinkButton";
import { Logo } from "@/components/ui/Logo";
import {
  SHOWCASE_OFFER_WINDOW_LABEL,
  SHOWCASE_PATH,
  WEEKDAY_NAMES,
  directionsUrl,
  findShowcasePartner,
  hoursLabel,
  inkFor,
  londonNow,
  openStatus,
  partnerPath,
  type Weekday,
} from "@/lib/rewards/partner-showcase";
import { findGooglePlace } from "@/lib/rewards/google-places";

// Dynamic so "Open now" and "Offer today" follow the venue's own clock.
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ partnerId: string }> };

// Monday first, as Leeds venues publish their hours.
const WEEK: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const partner = findShowcasePartner((await params).partnerId);
  if (!partner) return { title: "Leeds partner offers" };
  const headline = partner.offers.map((offer) => offer.title).join(" · ");
  const title = `${partner.name}: ${headline}`;
  const description = `${headline} at ${partner.name}, ${partner.area}. Sign in and verify rent before redeeming. Check current availability and terms in your Rewards account.`;
  return {
    title,
    description,
    openGraph: { title: `${title} · Accqui`, description, type: "website", url: partnerPath(partner) },
    twitter: { card: "summary_large_image", title: `${title} · Accqui`, description },
  };
}

export default async function ShowcasePartnerPage({ params }: Props) {
  const partner = findShowcasePartner((await params).partnerId);
  // An unknown or retired partner link returns to the list instead of a dead end.
  if (!partner) redirect(`${SHOWCASE_PATH}#live-rewards`);
  const now = londonNow();
  const status = openStatus(partner, now);
  const directions = directionsUrl(partner);
  const google = await findGooglePlace({
    name: partner.name,
    area: [partner.address, partner.postcode, "Leeds"].filter(Boolean).join(", "),
  }).catch(() => undefined);
  const googleMapsUrl = google?.googleMapsUri ?? directions;
  const headline = partner.offers.map((offer) => offer.title).join(" · ");

  return <main className="marketplace">
    <nav className="market-nav" aria-label="Accqui Rent Rewards">
      <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
      <div className="market-nav__links"><Link href="/rent-rewards">Rent rewards</Link><Link href="/events">Events</Link><Link href="/partners">For businesses</Link></div>
      <div className="market-nav__actions"><Link href="/auth/signin?next=/app/discover">Sign in</Link><Link className="market-button market-button--ink" href="/auth/signup?next=/app/rent">Join free</Link></div>
    </nav>

    <div className="market-partner-page">
      <Link className="market-partner-back" href={`${SHOWCASE_PATH}#live-rewards`}><ArrowLeft size={15} aria-hidden /> All partners and offers</Link>
      <article className="market-partner-hero">
        <header className="market-partner-hero__band" style={{ backgroundColor: partner.tint, color: inkFor(partner.tint) }}>
          <div><span>{partner.category}</span><h1>{partner.name}</h1><p>{partner.area}{partner.postcode ? `, ${partner.postcode}` : ""}</p></div>
          <PartnerLogo partner={partner} large />
        </header>
        <div className="market-partner-hero__body">
          <section className="market-partner-offers" aria-label={partner.offers.length === 1 ? "Offer" : "Offers"}>
            <OfferList partner={partner} now={now} />
            <p className="market-partner-note"><b>Verified rent is required before any offer redemption.</b> Standard offers then cost zero points. Sign in to check the current offer and redeem while staff are ready. Showcase dates: {SHOWCASE_OFFER_WINDOW_LABEL}.</p>
            <Link className="market-button market-button--ink" href="/auth/signin?next=/app/discover">Sign in to view your offers</Link>
            <div className="market-showcase-share">
              <ShareLinkButton path={partnerPath(partner)} title={`${partner.name}: ${headline}`} text={`${headline} at ${partner.name}. Verified rent is required before redemption; check current availability in your Rewards account.`} />
            </div>
          </section>
          <div className="market-partner-details">
            {status ? <OpenStatusBadge status={status} /> : null}
            <div><h2>Opening hours</h2>{partner.hours?.length ? <>
              <table className="market-hours">
                <caption className="sr-only">Opening hours</caption>
                <tbody>{WEEK.map((day) => <tr key={day} aria-current={day === now.weekday ? "date" : undefined}><th scope="row">{WEEKDAY_NAMES[day]}</th><td>{hoursLabel(partner, day)}</td></tr>)}</tbody>
              </table>
              <p className="market-partner-note">Hours as published by the business. Check before you travel.</p>
            </> : <p className="market-partner-note">Opening hours are coming soon. Check with the business before you travel.</p>}</div>
            <ServiceBadges partner={partner} />
            {googleMapsUrl ? <div className="market-popular-times"><BarChart3 size={22} aria-hidden /><div><h2>Popular times</h2><p>Plan around the rush. Google Maps may show this place’s usual busy periods and live busyness.</p><a className="market-partner-card__link" href={googleMapsUrl} target="_blank" rel="noopener noreferrer">View popular times on Google Maps <ArrowUpRight size={15} aria-hidden /><span className="sr-only">(opens in a new tab)</span></a></div></div> : null}
            <div><h2>Address</h2>{partner.address ? <address>{partner.address}<br />{partner.postcode}</address> : <p className="market-partner-note">The address is coming soon.</p>}</div>
            <div className="market-showcase-links">
              {directions ? <a className="market-partner-card__link" href={directions} target="_blank" rel="noopener noreferrer">Directions <ArrowUpRight size={15} aria-hidden /><span className="sr-only">(opens in a new tab)</span></a> : null}
              {partner.link ? <a className="market-partner-card__link" href={partner.link.href} target="_blank" rel="noopener noreferrer">{partner.link.label} <ArrowUpRight size={15} aria-hidden /><span className="sr-only">(opens in a new tab)</span></a> : null}
            </div>
          </div>
        </div>
      </article>
      <section className="market-partner-section" aria-label="How to use this offer"><OfferSteps onPartnerPage /></section>
    </div>

    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></div></footer>
  </main>;
}
