"use client";

import Link from "next/link";
import { ArrowUpRight, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { RewardPartner } from "@/lib/rewards/catalogue";

export function DiscoveryFilters({ partners }: { partners: RewardPartner[] }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const categories = ["All", ...Array.from(new Set(partners.map((partner) => partner.category)))];
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return partners.filter((partner) =>
      (category === "All" || partner.category === category) &&
      (!needle || `${partner.name} ${partner.category} ${partner.area} ${partner.headline}`.toLowerCase().includes(needle)),
    );
  }, [category, partners, query]);

  return (
    <>
      <label className="rewards-search">
        <Search size={20} aria-hidden />
        <span className="sr-only">Search places and offers</span>
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search coffee, food, wellbeing…" />
      </label>
      <div className="rewards-chips" aria-label="Filter by category">
        {categories.map((item) => <button key={item} className={category === item ? "is-active" : ""} onClick={() => setCategory(item)}>{item}</button>)}
      </div>
      <div className="rewards-place-grid">
        {filtered.map((partner) => (
          <Link className="rewards-place-card" href={`/app/partner/${partner.slug}`} key={partner.slug}>
            <span className="rewards-place-card__art" style={{ background: partner.tint }}><span>{partner.name.slice(0, 1)}</span></span>
            <span className="rewards-place-card__body">
              <span className="rewards-place-card__meta">{partner.category} · {partner.distance}</span>
              <strong>{partner.name}</strong>
              <b>{partner.headline}</b>
              <span>{partner.area}</span>
            </span>
            <ArrowUpRight size={20} />
          </Link>
        ))}
      </div>
      {filtered.length === 0 ? <div className="rewards-empty"><strong>{partners.length === 0 ? "No partners available yet" : "No matches yet"}</strong><p>{partners.length === 0 ? "Published partners and their offers will appear here when available." : "Try another category or a broader search."}</p></div> : null}
    </>
  );
}
