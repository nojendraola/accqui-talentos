/* eslint-disable @next/next/no-img-element -- Official logos are served by Accqui's fixed allowlisted proxy. */

import { Accessibility } from "lucide-react";
import {
  SHOWCASE_OFFER_WINDOW_LABEL,
  isOfferRunning,
  offerLimitLabel,
  type LondonMoment,
  type OpenStatus,
  type ShowcasePartner,
} from "@/lib/rewards/partner-showcase";
import "./partner-showcase.css";

/** Every offer the partner gives, each with its own "today" badge and people limit. */
export function OfferList({ partner, now }: { partner: ShowcasePartner; now: Pick<LondonMoment, "date" | "weekday"> }) {
  return <div className="market-offer-list">{partner.offers.map((offer) => {
    const limit = offerLimitLabel(offer);
    return <div key={offer.title}>
      <span>Open offer</span>{isOfferRunning(offer, now) ? <em className="market-showcase-today">Offer today</em> : null}
      <strong>{offer.title}</strong>
      <p>{offer.when ? `${offer.when}. ` : ""}{offer.conditions} Mention Accqui when you pay.</p>
      {limit ? <p className="market-showcase-limit">{limit}</p> : null}
    </div>;
  })}</div>;
}

export function PartnerLogo({ partner, large = false }: { partner: ShowcasePartner; large?: boolean }) {
  return <div className={large ? "market-showcase-logo market-showcase-logo--large" : "market-showcase-logo"}>
    {partner.logo ? <img src={partner.logo.src} width={partner.logo.width} height={partner.logo.height} alt={`${partner.name} logo`} loading={large ? "eager" : "lazy"} /> : <strong>{partner.name}</strong>}
  </div>;
}

export function OfferSteps({ onPartnerPage = false }: { onPartnerPage?: boolean }) {
  return <ol className="market-showcase-steps" aria-label="How to use an offer">
    <li><b>1</b><span><strong>{onPartnerPage ? "Check the hours" : "Choose a place"}</strong>{onPartnerPage ? "Opening hours are above. Check them before you travel." : "Filter by what’s open now or has its offer today."}</span></li>
    <li><b>2</b><span><strong>Mention Accqui when you pay</strong>Tell the staff before you pay. No app, account or points needed.</span></li>
    <li><b>3</b><span><strong>Enjoy the discount</strong>Each business confirms which items are included. Offers run {SHOWCASE_OFFER_WINDOW_LABEL}.</span></li>
  </ol>;
}

export function ServiceBadges({ partner }: { partner: ShowcasePartner }) {
  if (!partner.services?.length && !partner.access) return null;
  return <ul className="market-showcase-badges" aria-label={`${partner.name} services`}>
    {partner.services?.map((service) => <li key={service}>{service}</li>)}
    {partner.access ? <li><Accessibility size={13} aria-hidden /> {partner.access}</li> : null}
  </ul>;
}

export function OpenStatusBadge({ status }: { status: OpenStatus }) {
  return <span className={status.open ? "market-showcase-status market-showcase-status--open" : "market-showcase-status"}>
    <i aria-hidden />{status.label}
  </span>;
}
