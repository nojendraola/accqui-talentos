"use client";
/* eslint-disable @next/next/no-img-element -- Official logos are served by Accqui's fixed allowlisted proxy. */

import { useMemo, useState } from "react";
import { ArrowUpRight, MapPin, Search } from "lucide-react";
import {
  SHOWCASE_GROUPS,
  directionsUrl,
  isOfferAvailable,
  type ShowcaseGroup,
  type ShowcasePartner,
  type Weekday,
} from "@/lib/rewards/partner-showcase";
import "./partner-showcase.css";

type Filter = "All" | ShowcaseGroup;

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** White or ink text, whichever reads better on the partner's brand tint. */
function inkFor(tint: string): string {
  const [r, g, b] = [1, 3, 5].map((start) => channel(Number.parseInt(tint.slice(start, start + 2), 16)));
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.05 ? "#fff" : "#0f111e";
}

export function PartnerShowcase({ partners, today }: {
  partners: readonly ShowcasePartner[];
  today: { date: string; weekday: Weekday };
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<Filter>("All");
  const [todayOnly, setTodayOnly] = useState(false);
  const results = useMemo(() => partners.filter((partner) => {
    const q = query.trim().toLowerCase();
    const haystack = [partner.name, partner.category, partner.area, partner.postcode, partner.offer.title].join(" ").toLowerCase();
    return (group === "All" || partner.group === group)
      && (!todayOnly || isOfferAvailable(partner, today))
      && (!q || haystack.includes(q));
  }), [partners, group, todayOnly, query, today]);

  return <>
    <div className="market-toolbar" role="group" aria-label="Filter participating places">
      <label><Search size={17} aria-hidden /><span className="sr-only">Search partners</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search partners, food or areas" /></label>
      <div className="market-chips" role="group" aria-label="Partner type">
        {(["All", ...SHOWCASE_GROUPS] as const).map((item) => <button key={item} type="button" aria-pressed={group === item} onClick={() => setGroup(item)}>{item}</button>)}
        <button type="button" aria-pressed={todayOnly} onClick={() => setTodayOnly((value) => !value)}>Available today</button>
      </div>
      <span className="market-result-count" aria-live="polite">{results.length} {results.length === 1 ? "place" : "places"}</span>
    </div>
    {results.length === 0 ? <div className="market-state"><Search size={26} aria-hidden /><h3>No places match those filters.</h3><p>Try another area, partner name or type of place.</p><button className="market-button market-button--line" type="button" onClick={() => { setQuery(""); setGroup("All"); setTodayOnly(false); }}>Clear filters</button></div> :
      <div className="market-partner-grid" data-catalogue-state="showcase">{results.map((partner) => {
        const available = isOfferAvailable(partner, today);
        return <article className="market-partner-card" key={partner.id}>
          <div className="market-partner-card__top" style={{ backgroundColor: partner.tint, color: inkFor(partner.tint) }}>
            <span>{partner.category}</span>
            <div className="market-showcase-logo">{partner.logoUrl ? <img src={partner.logoUrl} alt={`${partner.name} logo`} loading="lazy" /> : <strong>{partner.name}</strong>}</div>
          </div>
          <div className="market-partner-card__body">
            <div><h3>{partner.name}</h3><p className="market-location"><MapPin size={14} aria-hidden /> {partner.area}, {partner.postcode}</p></div>
            <div className="market-offer-list"><div>
              <span>Open offer</span>{available ? <em className="market-showcase-today">Available today</em> : null}
              <strong>{partner.offer.title}</strong>
              <p>{partner.offer.when}. {partner.offer.conditions} Mention Accqui when you pay.</p>
            </div></div>
            <p className="market-showcase-address">{partner.address} {partner.postcode}</p>
            <div className="market-showcase-links">
              <a className="market-partner-card__link" href={directionsUrl(partner)} target="_blank" rel="noopener noreferrer">Directions <ArrowUpRight size={15} aria-hidden /><span className="sr-only">(opens in a new tab)</span></a>
              {partner.link ? <a className="market-partner-card__link" href={partner.link.href} target="_blank" rel="noopener noreferrer">{partner.link.label} <ArrowUpRight size={15} aria-hidden /><span className="sr-only">(opens in a new tab)</span></a> : null}
            </div>
          </div>
        </article>;
      })}</div>}
  </>;
}
