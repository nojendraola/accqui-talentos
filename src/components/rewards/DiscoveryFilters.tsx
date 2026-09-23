/* eslint-disable @next/next/no-img-element -- Google Place photo URLs are short-lived, signed and deliberately not optimised or cached. */
"use client";

import Link from "next/link";
import { ArrowUpRight, Heart, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { RewardPartner } from "@/lib/rewards/catalogue";
import { saveFavourite } from "@/app/app/favourite-actions";

export function DiscoveryFilters({ partners, initialFavourites = null }: { partners: RewardPartner[]; initialFavourites?: string[] | null }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [favourites, setFavourites] = useState(initialFavourites ?? []);
  const [savedOnly, setSavedOnly] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  async function toggleFavourite(partnerId: string) {
    if (pending || initialFavourites === null) return;
    setPending(partnerId);
    setError("");
    try {
      const result = await saveFavourite({ partnerId, favourite: !favourites.includes(partnerId) });
      if (!result.ok) { setError(result.message); return; }
      setFavourites((current) => result.favourite ? [...new Set([...current, partnerId])] : current.filter((id) => id !== partnerId));
    } catch {
      setError("We could not confirm your save. Refresh or try again.");
    } finally { setPending(null); }
  }
  const categories = ["All", ...Array.from(new Set(partners.map((partner) => partner.category)))];
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return partners.filter((partner) =>
      (!savedOnly || favourites.includes(partner.slug)) &&
      (category === "All" || partner.category === category) &&
      (!needle || `${partner.name} ${partner.category} ${partner.area} ${partner.headline}`.toLowerCase().includes(needle)),
    );
  }, [category, partners, query, savedOnly, favourites]);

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
      <div className="rewards-chips">
        <button aria-pressed={savedOnly} disabled={initialFavourites === null} className={savedOnly ? "is-active" : ""} onClick={() => setSavedOnly(!savedOnly)}>Saved places</button>
      </div>
      {initialFavourites === null && partners.length > 0 ? <p role="status">Saved places are unavailable. Refresh to try again.</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      <div className="rewards-place-grid">
        {filtered.map((partner) => (
          <article key={partner.slug}>
          <Link className="rewards-place-card" href={`/app/partner/${partner.slug}`}>
            <span className="rewards-place-card__art" style={{ background: partner.tint }}>{partner.google?.photoUrl ? <img src={partner.google.photoUrl} alt="" /> : <span>{partner.name.slice(0, 1)}</span>}{partner.google ? <small>Google</small> : null}</span>
            <span className="rewards-place-card__body">
              <span className="rewards-place-card__meta">{partner.category} · {partner.distance}</span>
              <strong>{partner.name}</strong>
              <b>{partner.headline}</b>
              <span>{partner.area}</span>
              {partner.google?.openNow !== undefined ? <span className={partner.google.openNow ? "is-open" : "is-closed"}>{partner.google.openNow ? "Open now" : "Closed now"}{partner.google.rating ? ` · ${partner.google.rating.toFixed(1)} ★` : ""}</span> : null}
            </span>
            <ArrowUpRight size={20} />
          </Link>
          {partner.google?.photoAttributions.length ? <div className="rewards-google-photo-credit">Photo: {partner.google.photoAttributions.map((item, index) => <span key={item.uri}>{index ? ", " : ""}<a href={item.uri} target="_blank" rel="noreferrer">{item.displayName}</a></span>)}</div> : null}
          <div className="rewards-chips">
            <button aria-label={`${favourites.includes(partner.slug) ? "Unsave" : "Save"} ${partner.name}`} aria-pressed={favourites.includes(partner.slug)} disabled={pending !== null || initialFavourites === null} onClick={() => toggleFavourite(partner.slug)}>
              <Heart size={16} aria-hidden fill={favourites.includes(partner.slug) ? "currentColor" : "none"} /> {pending === partner.slug ? "Saving…" : favourites.includes(partner.slug) ? "Saved" : "Save place"}
            </button>
          </div>
          </article>
        ))}
      </div>
      {filtered.length === 0 ? <div className="rewards-empty"><strong>{partners.length === 0 ? "No partners available yet" : savedOnly ? "No saved places match" : "No matches yet"}</strong><p>{partners.length === 0 ? "Published partners and their offers will appear here when available." : savedOnly ? "Save a place to find it here, or adjust your filters." : "Try another category or a broader search."}</p></div> : null}
    </>
  );
}
