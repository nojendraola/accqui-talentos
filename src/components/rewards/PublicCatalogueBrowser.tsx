"use client";

import Link from "next/link";
import { ArrowUpRight, MapPin, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { PublicCataloguePartner } from "@/lib/rewards/public-catalogue";
import { PublicPartnerLogo } from "./PublicPartnerLogo";

export function PublicCatalogueBrowser({ partners }: { partners: readonly PublicCataloguePartner[] }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const categories = useMemo(
    () => ["All", ...Array.from(new Set(partners.map((partner) => partner.category))).sort()],
    [partners],
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("en-GB");
    return partners.filter((partner) => {
      const locationText = partner.locations.map((location) => `${location.address} ${location.postcode}`).join(" ");
      const offerText = partner.offers.map((offer) => `${offer.title} ${offer.description}`).join(" ");
      const haystack = `${partner.name} ${partner.category} ${partner.tags.join(" ")} ${locationText} ${offerText}`.toLocaleLowerCase("en-GB");
      return (category === "All" || partner.category === category) && (!needle || haystack.includes(needle));
    });
  }, [category, partners, query]);

  return (
    <section aria-labelledby="catalogue-results-title">
      <h2 className="sr-only" id="catalogue-results-title">Partner results</h2>
      <label className="public-catalogue-search">
        <Search size={20} aria-hidden />
        <span className="sr-only">Search partners, places and offers</span>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search food, matcha, cafés…"
          type="search"
        />
      </label>
      <div className="public-catalogue-filters" aria-label="Filter partners by category">
        {categories.map((item) => (
          <button type="button" key={item} aria-pressed={category === item} onClick={() => setCategory(item)}>
            {item}
          </button>
        ))}
      </div>
      <p className="public-catalogue-count" aria-live="polite">
        {filtered.length} {filtered.length === 1 ? "place" : "places"}
      </p>
      {filtered.length ? (
        <div className="public-catalogue-grid">
          {filtered.map((partner) => {
            const location = partner.locations.find((item) => item.primary) ?? partner.locations[0];
            const offer = partner.offers[0];
            return (
              <article className="public-partner-card" key={partner.id}>
                <PublicPartnerLogo partner={partner} />
                <div className="public-partner-card__body">
                  <span>{partner.category}</span>
                  <h2>{partner.name}</h2>
                  <p>{partner.description}</p>
                  {offer ? <strong>{offer.title}</strong> : <strong>Member benefits available</strong>}
                  {location ? <small><MapPin size={14} aria-hidden />{location.address}, {location.postcode}</small> : null}
                </div>
                <Link href={`/discover/${partner.id}`} aria-label={`View ${partner.name} and its offers`}>
                  View place <ArrowUpRight size={16} aria-hidden />
                </Link>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="public-catalogue-state">
          <Search size={24} aria-hidden />
          <h2>No matching places</h2>
          <p>Try another category or a broader search.</p>
        </div>
      )}
    </section>
  );
}
