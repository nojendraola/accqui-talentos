"use client";

/* eslint-disable @next/next/no-img-element -- Use only the official logo URL supplied by the public catalogue. */
import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, ArrowUpRight, MapPin, Search } from "lucide-react";
import type { PublicCatalogue, PublicCatalogueLocation, PublicCatalogueOffer, PublicCataloguePartner } from "@/lib/rewards/public-catalogue";
import { partnerVisitHours } from "@/lib/rewards/discovery-partners";
import "./partner-showcase.css";

type Hrefs = Readonly<Record<string, string>>;

// Links are prepared by the server so product routing and server-only catalogue
// helpers do not cross into the browser bundle.
export function PublicRewardsCatalogue({ catalogue, partnerHrefs, offerHrefs }: {
  catalogue: PublicCatalogue;
  partnerHrefs: Hrefs;
  offerHrefs: Hrefs;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const categories = useMemo(() => [...new Set(catalogue.partners.map((item) => item.category))], [catalogue.partners]);
  const selectedCategory = category && categories.includes(category) ? category : null;
  const results = useMemo(() => catalogue.partners.filter((partner) => {
    const needle = query.trim().toLocaleLowerCase("en-GB");
    const haystack = [partner.name, partner.category, partner.description, ...(partner.tags ?? []),
      ...partner.locations.flatMap((location) => [location.name, location.area, location.address, location.postcode]),
      ...partner.offers.flatMap((offer) => [offer.title, offer.description, offer.terms])].filter(Boolean).join(" ").toLocaleLowerCase("en-GB");
    return (!selectedCategory || partner.category === selectedCategory) && (!needle || haystack.includes(needle));
  }), [catalogue.partners, selectedCategory, query]);

  return <>
    <div className="market-toolbar market-toolbar--showcase" role="group" aria-label="Filter participating places">
      <label><Search size={17} aria-hidden /><span className="sr-only">Search partners</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search partners, offers or areas" /></label>
      <span className="market-result-count" aria-live="polite">{results.length} {results.length === 1 ? "place" : "places"}</span>
      <div className="market-chips" role="group" aria-label="Partner category">
        <button type="button" aria-pressed={!selectedCategory} onClick={() => setCategory(null)}>All</button>
        {categories.map((item) => <button key={item} type="button" aria-pressed={selectedCategory === item} onClick={() => setCategory(item)}>{item}</button>)}
      </div>
    </div>
    {results.length === 0 ? <div className="market-state" role="status"><Search size={26} aria-hidden /><h3>{catalogue.partners.length ? "No places match that search." : "No partners are published yet."}</h3><p>{catalogue.partners.length ? "Try another area, partner name or category." : "Partners and offers will appear here when they are published."}</p>{catalogue.partners.length ? <button className="market-button market-button--line" type="button" onClick={() => { setQuery(""); setCategory(null); }}>Clear filters</button> : null}</div> :
      <div className="market-partner-grid" data-catalogue-state="live">{results.map((partner) => {
        const location = partner.locations.find((item) => item.primary) ?? partner.locations[0];
        return <article className="market-partner-card" key={partner.id} style={{ overflowWrap: "anywhere" }}>
          <div className="market-partner-card__top" style={{ backgroundColor: partner.tint, color: publicCatalogueInk(partner.tint) }}><span>{partner.category}</span><PublicPartnerLogo partner={partner} /></div>
          <div className="market-partner-card__body">
            <div><h3><Link className="market-showcase-name" href={partnerHrefs[partner.id]}>{partner.name}</Link></h3>{location ? <p className="market-location"><MapPin size={14} aria-hidden />{location.area}</p> : null}</div>
            <PublicOfferList offers={partner.offers} offerHrefs={offerHrefs} compact />
            <Link className="market-button market-button--ink market-card-action" href={partnerHrefs[partner.id]}>View offers <ArrowRight size={15} aria-hidden /></Link>
          </div>
        </article>;
      })}</div>}
  </>;
}

/** Choose readable ink for the API's published colour, including dark bands. */
function publicCatalogueInk(tint: string): string {
  const channels = [1, 3, 5].map((offset) => parseInt(tint.slice(offset, offset + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  return luminance > 0.179 ? "#0f111e" : "#ffffff";
}

export function PublicPartnerLogo({ partner, large = false }: { partner: PublicCataloguePartner; large?: boolean }) {
  if (!partner.officialBrand?.logoUrl) return null;
  return <div className={large ? "market-showcase-logo market-showcase-logo--large" : "market-showcase-logo"}>
    <img src={partner.officialBrand.logoUrl} alt={`${partner.name} logo`} width={large ? 104 : 64} height={large ? 104 : 64} loading={large ? "eager" : "lazy"} />
  </div>;
}

export function PublicPartnerTags({ partner }: { partner: PublicCataloguePartner }) {
  return partner.tags?.length ? <ul className="market-showcase-badges" aria-label={`${partner.name} business details`}>{partner.tags.map((tag, index) => <li key={`${tag}-${index}`}>{tag}</li>)}</ul> : null;
}

export function PublicPartnerHeading({ partner }: { partner: PublicCataloguePartner }) {
  const location = partner.locations.find((item) => item.primary) ?? partner.locations[0];
  return <header className="market-partner-hero__band" style={{ backgroundColor: partner.tint, color: publicCatalogueInk(partner.tint) }}>
    <div><span>{partner.category}</span><h1>{partner.name}</h1>{location ? <p>{location.area}{location.postcode ? `, ${location.postcode}` : ""}</p> : null}</div>
    <PublicPartnerLogo partner={partner} large />
  </header>;
}

function offerDetails(offer: PublicCatalogueOffer) {
  const expiry = offer.validTo ? new Date(offer.validTo) : undefined;
  return <>
    {offer.description ? <p style={{ whiteSpace: "pre-wrap" }}>{offer.description}</p> : null}
    <dl className="market-offer-facts">
      {typeof offer.pointsCost === "number" ? <><dt>Published points cost</dt><dd style={{ marginLeft: 0 }}>{offer.pointsCost.toLocaleString("en-GB")} points</dd></> : null}
      {typeof offer.discountPercent === "number" ? <><dt>Published discount</dt><dd style={{ marginLeft: 0 }}>{offer.discountPercent}%</dd></> : null}
      {typeof offer.pointsBonus === "number" ? <><dt>Published points bonus</dt><dd style={{ marginLeft: 0 }}>{offer.pointsBonus.toLocaleString("en-GB")} points</dd></> : null}
      {typeof offer.cashbackPence === "number" ? <><dt>Published cashback</dt><dd style={{ marginLeft: 0 }}>{new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(offer.cashbackPence / 100)}</dd></> : null}
      <dt>Published end date</dt><dd style={{ marginLeft: 0 }}>{expiry && Number.isFinite(expiry.getTime()) ? <time dateTime={offer.validTo}>{new Intl.DateTimeFormat("en-GB", { dateStyle: "long", ...(offer.validTo?.includes("T") ? { timeStyle: "short" as const } : {}), timeZone: "Europe/London" }).format(expiry)}</time> : "Not published"}</dd>
      {typeof offer.voucherValidityMinutes === "number" ? <><dt>Published voucher validity</dt><dd style={{ marginLeft: 0 }}>{offer.voucherValidityMinutes} minutes</dd></> : null}
    </dl>
    <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{offer.terms || "Offer terms are not published. Check with the business and in your account before use."}</p>
  </>;
}

function offerExpiry(offer: PublicCatalogueOffer) {
  if (!offer.validTo) return null;
  const end = new Date(offer.validTo);
  return Number.isFinite(end.getTime()) ? <time className="market-offer-expiry" dateTime={offer.validTo}>Until {new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }).format(end)}</time> : null;
}

export function PublicOfferList({ offers, offerHrefs, detailed = false, compact = false }: { offers: readonly PublicCatalogueOffer[]; offerHrefs: Hrefs; detailed?: boolean; compact?: boolean }) {
  return <div className="market-offer-list">{offers.length ? offers.map((offer) => <div key={offer.id}>
    <span>Offer</span><strong>{offer.title}</strong>
    <p className="market-offer-cost">{typeof offer.pointsCost === "number" ? `${offer.pointsCost.toLocaleString("en-GB")} points` : "Check points cost in your account"}</p>
    {offerExpiry(offer)}
    <details className="market-disclosure"><summary>Offer terms and details</summary><section aria-label={`Terms and details: ${offer.title}`}>{offerDetails(offer)}</section></details>
    {!compact ? <Link className={detailed ? "market-button market-button--ink market-offer-action" : undefined} href={offerHrefs[offer.id]}>Sign in to view offer <ArrowRight size={14} aria-hidden /></Link> : null}
  </div>) : <div className="market-offer-list__quiet"><span>Participating partner</span><strong>No offers are published.</strong><p>Check back for new offers from this business.</p></div>}</div>;
}

export function PublicLocationDetails({ location, compact = false }: { location: PublicCatalogueLocation; compact?: boolean }) {
  const hours = partnerVisitHours({ ownedOpeningHours: location.openingHours, ownedHoursLocationName: location.name });
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const address = [location.address, location.postcode].filter(Boolean).join(", ");
  const directions = location.address ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}` : undefined;
  return <section className="market-partner-details" aria-label={location.name}>
    <div>{compact ? <p><b>{location.name}</b></p> : <h2>{location.name}</h2>}<p className="market-location"><MapPin size={14} aria-hidden />{location.area}</p>
      {address ? <address>{address}</address> : <p className="market-partner-note">Street address is not published.</p>}
    </div>
    {compact ? null : <details className="market-disclosure"><summary>Opening hours</summary>{hours ? <>
      <table className="market-hours"><caption className="sr-only">{location.name} business opening hours</caption><tbody>{[1, 2, 3, 4, 5, 6, 0].map((day, index) => <tr key={day}><th scope="row">{names[day]}</th><td>{location.openingHours?.some((period) => period.day === day) ? hours.weekdayDescriptions[index].slice(names[day].length + 2) : "Not published"}</td></tr>)}</tbody></table>
      <p className="market-partner-note">Hours as published by the business. Check before you travel.</p>
    </> : <p className="market-partner-note">Opening hours are not published. Check with the business before you travel.</p>}</details>}
    {directions ? <a className="market-partner-card__link" href={directions} target="_blank" rel="noopener noreferrer">Directions <ArrowUpRight size={15} aria-hidden /><span className="sr-only">(opens in a new tab)</span></a> : null}
  </section>;
}
