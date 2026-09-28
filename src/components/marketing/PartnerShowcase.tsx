"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, ArrowUpRight, MapPin, Search, X } from "lucide-react";
import {
  SHOWCASE_GROUPS,
  directionsUrl,
  hoursLabel,
  inkFor,
  isOfferAvailable,
  openStatus,
  partnerPath,
  type LondonMoment,
  type ShowcaseGroup,
  type ShowcasePartner,
} from "@/lib/rewards/partner-showcase";
import { OfferList, OpenStatusBadge, PartnerLogo, ServiceBadges } from "./PartnerShowcaseParts";
import "./partner-showcase.css";

type Filter = "All" | ShowcaseGroup;

export function PartnerShowcase({ partners, now }: { partners: readonly ShowcasePartner[]; now: LondonMoment }) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<Filter>("All");
  const [offerToday, setOfferToday] = useState(false);
  const [openNow, setOpenNow] = useState(false);
  const results = useMemo(() => partners.filter((partner) => {
    const q = query.trim().toLowerCase();
    const haystack = [partner.name, partner.category, partner.area, partner.postcode ?? "", ...partner.offers.map((offer) => offer.title)].join(" ").toLowerCase();
    return (group === "All" || partner.group === group)
      && (!offerToday || isOfferAvailable(partner, now))
      && (!openNow || openStatus(partner, now)?.open === true)
      && (!q || haystack.includes(q));
  }), [partners, group, offerToday, openNow, query, now]);

  function clearFilters() {
    setQuery(""); setGroup("All"); setOfferToday(false); setOpenNow(false);
  }

  const hasFilters = Boolean(query.trim()) || group !== "All" || offerToday || openNow;

  return <>
    <div className="market-toolbar market-toolbar--showcase" role="group" aria-label="Filter participating places">
      <label><Search size={17} aria-hidden /><span className="sr-only">Search partners</span><input type="search" autoComplete="off" aria-controls="partner-results" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search partners, food or areas" />{query ? <button className="market-search-clear" type="button" aria-label="Clear search" onClick={() => setQuery("")}><X size={16} aria-hidden /></button> : null}</label>
      <span className="market-result-count" aria-live="polite">{results.length} {results.length === 1 ? "place" : "places"}</span>
      <div className="market-chips" role="group" aria-label="Partner category">
        {(["All", ...SHOWCASE_GROUPS] as const).map((item) => <button key={item} type="button" aria-pressed={group === item} onClick={() => setGroup(item)}>{item}</button>)}
      </div>
      <div className="market-chips market-chips--availability" role="group" aria-label="Availability">
        <button type="button" aria-pressed={offerToday} onClick={() => setOfferToday((value) => !value)}>Offer today</button>
        <button type="button" aria-pressed={openNow} onClick={() => setOpenNow((value) => !value)}>Open now</button>
        {hasFilters ? <button className="market-clear-filters" type="button" onClick={clearFilters}>Clear all</button> : null}
      </div>
    </div>
    {results.length === 0 ? <div className="market-state" role="status"><Search size={26} aria-hidden /><h3>No places match those filters.</h3><p>Try another area, partner name or filter.</p><button className="market-button market-button--line" type="button" onClick={clearFilters}>Clear filters</button></div> :
      <div id="partner-results" className="market-partner-grid" data-catalogue-state="showcase">{results.map((partner) => {
        const status = openStatus(partner, now);
        const today = hoursLabel(partner, now.weekday);
        const directions = directionsUrl(partner);
        return <article className="market-partner-card" key={partner.id}>
          <div className="market-partner-card__top" style={{ backgroundColor: partner.tint, color: inkFor(partner.tint) }}>
            <span>{partner.category}</span>
            <PartnerLogo partner={partner} />
          </div>
          <div className="market-partner-card__body">
            <div>
              <h3><Link className="market-showcase-name" href={partnerPath(partner)}>{partner.name}</Link></h3>
              <p className="market-location"><MapPin size={14} aria-hidden /> {partner.area}{partner.postcode ? `, ${partner.postcode}` : ""}</p>
              {status ? <OpenStatusBadge status={status} /> : null}
            </div>
            <OfferList partner={partner} now={now} />
            <ServiceBadges partner={partner} />
            {partner.address || today ? <p className="market-showcase-address">{partner.address ? `${partner.address} ${partner.postcode ?? ""}` : null}{partner.address && today ? <br /> : null}{today ? `Today: ${today}` : null}</p> : null}
            <div className="market-showcase-links">
              <Link className="market-partner-card__link" href={partnerPath(partner)}>See offers and details <ArrowRight size={15} aria-hidden /></Link>
              {directions ? <a className="market-partner-card__link" href={directions} target="_blank" rel="noopener noreferrer">Directions <ArrowUpRight size={15} aria-hidden /><span className="sr-only">(opens in a new tab)</span></a> : null}
              {partner.link ? <a className="market-partner-card__link" href={partner.link.href} target="_blank" rel="noopener noreferrer">{partner.link.label} <ArrowUpRight size={15} aria-hidden /><span className="sr-only">(opens in a new tab)</span></a> : null}
            </div>
          </div>
        </article>;
      })}</div>}
  </>;
}
