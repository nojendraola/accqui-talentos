"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, MapPin, Search, Store } from "lucide-react";
import type { PublicCatalogue } from "@/lib/rewards/public-catalogue";

export function PublicRewardsCatalogue({ catalogue }: { catalogue: PublicCatalogue }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const categories = useMemo(() => ["All", ...new Set(catalogue.partners.map((item) => item.category))], [catalogue.partners]);
  const results = useMemo(() => catalogue.partners.filter((partner) => {
    const q = query.trim().toLowerCase();
    const matchesCategory = category === "All" || partner.category === category;
    const haystack = [partner.name, partner.category, partner.description, ...partner.tags, ...partner.locations.map((location) => location.area)].join(" ").toLowerCase();
    return matchesCategory && (!q || haystack.includes(q));
  }), [catalogue.partners, category, query]);

  return <>
    <div className="market-toolbar" aria-label="Filter participating places">
      <label><Search size={17} aria-hidden /><span className="sr-only">Search partners</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search partners or areas" /></label>
      <div className="market-chips" aria-label="Partner category">{categories.map((item) => <button key={item} type="button" aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>)}</div>
      <span className="market-result-count" aria-live="polite">{results.length} {results.length === 1 ? "place" : "places"}</span>
    </div>
    {results.length === 0 ? <div className="market-state"><Search size={26} aria-hidden /><h3>No places match that search.</h3><p>Try another area, partner name or category.</p><button className="market-button market-button--line" type="button" onClick={() => { setQuery(""); setCategory("All"); }}>Clear filters</button></div> :
      <div className="market-partner-grid" data-catalogue-state="live">{results.map((partner) => {
        const offers = catalogue.offers.filter((offer) => offer.partnerId === partner.id);
        const location = partner.locations.find((item) => item.primary) ?? partner.locations[0];
        return <article className="market-partner-card" key={partner.id}>
          <div className="market-partner-card__top" style={{ backgroundColor: partner.tint }}><span>{partner.category}</span><Store size={24} aria-hidden /></div>
          <div className="market-partner-card__body"><div><h3>{partner.name}</h3><p className="market-location"><MapPin size={14} aria-hidden /> {location.name}, {location.area}</p><p>{partner.description}</p></div>
            <div className="market-offer-list">{offers.length ? offers.map((offer) => <div key={offer.id}><span>Live member offer</span><strong>{offer.title}</strong><p className="market-offer-list__privacy">Points cost and complete terms are available to members.</p><Link href={`/auth/signin?next=${encodeURIComponent(`/app/offer/${offer.id}`)}`}>Sign in to see the offer <ArrowRight size={14} aria-hidden /></Link></div>) : <div className="market-offer-list__quiet"><span>Participating partner</span><strong>No offer published today</strong><p>New offers will appear here automatically when they go live.</p></div>}</div>
            <Link className="market-partner-card__link" href={`/auth/signin?next=${encodeURIComponent(`/app/partner/${partner.id}`)}`}>View {partner.name} in the portal <ArrowRight size={15} aria-hidden /></Link>
          </div>
        </article>;
      })}</div>}
  </>;
}
