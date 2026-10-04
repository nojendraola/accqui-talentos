/* eslint-disable @next/next/no-img-element -- Official partner logos are served through Accqui's strict allowlisted proxy. */
"use client";

import Link from "next/link";
import { ArrowUpRight, Heart, LocateFixed, Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { DiscoveryPartner } from "@/lib/rewards/discovery-partners";
import { saveFavourite } from "@/app/app/favourite-actions";
import { applyDiscoveryRadius, discoveryDistanceLabel, discoveryLocationError, validDiscoveryCoordinates, type DiscoveryCoordinates, type DiscoveryVenueLocations } from "@/lib/rewards/discovery-radius";
import styles from "./discovery-radius.module.css";

export function DiscoveryFilters({ partners, initialFavourites = null, locationDiscoveryEnabled = false }: {
  partners: (DiscoveryPartner & DiscoveryVenueLocations)[];
  initialFavourites?: string[] | null;
  /** Main supplies the server-controlled launch gate; omitted/non-true stays off. */
  locationDiscoveryEnabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [favourites, setFavourites] = useState(initialFavourites ?? []);
  const [savedOnly, setSavedOnly] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const enabled = locationDiscoveryEnabled === true;
  const [origin, setOrigin] = useState<DiscoveryCoordinates | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationStatus, setLocationStatus] = useState("");
  const [radiusKm, setRadiusKm] = useState<number | null>(null);
  const [nearestFirst, setNearestFirst] = useState(false);
  const request = useRef(0);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const locationHelpId = useId();
  // Drop the fix immediately if Main removes the gate, including before effects run.
  if (!enabled && (origin !== null || locating || locationStatus || radiusKm !== null || nearestFirst)) {
    setOrigin(null);
    setLocating(false);
    setLocationStatus("");
    setRadiusKm(null);
    setNearestFirst(false);
  }
  useEffect(() => () => {
    request.current += 1;
    if (timeout.current !== null) clearTimeout(timeout.current);
  }, [enabled]);

  function clearLocation() {
    request.current += 1;
    if (timeout.current !== null) clearTimeout(timeout.current);
    timeout.current = null;
    setOrigin(null);
    setLocating(false);
    setRadiusKm(null);
    setNearestFirst(false);
    setLocationStatus("Location cleared. Browsing all distances.");
  }

  function useMyLocation() {
    if (!enabled || locating) return;
    clearLocation();
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationStatus("Your browser does not support location. You can keep browsing all distances.");
      return;
    }
    setLocating(true);
    setLocationStatus("Finding your location…");
    const currentRequest = request.current;
    function finish(coordinates: DiscoveryCoordinates | null, message: string) {
      if (request.current !== currentRequest) return;
      request.current += 1;
      if (timeout.current !== null) clearTimeout(timeout.current);
      timeout.current = null;
      setOrigin(coordinates);
      setLocating(false);
      setLocationStatus(message);
    }
    // Bound even a browser that leaves its permission prompt unanswered.
    timeout.current = setTimeout(() => finish(null, discoveryLocationError(3)), 10_000);
    try {
      navigator.geolocation.getCurrentPosition((position) => {
        const coordinates = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        finish(validDiscoveryCoordinates(coordinates) ? coordinates : null,
          validDiscoveryCoordinates(coordinates) ? "Location ready. Choose a radius or sort by nearest." : discoveryLocationError(2));
      }, (failure) => finish(null, discoveryLocationError(failure.code)), {
        enableHighAccuracy: false, maximumAge: 0, timeout: 10_000,
      });
    } catch {
      finish(null, discoveryLocationError(2));
    }
  }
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
  const matching = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return partners.filter((partner) =>
      (!savedOnly || favourites.includes(partner.slug)) &&
      (category === "All" || partner.category === category) &&
      (!needle || `${partner.name} ${partner.category} ${partner.area} ${partner.headline}`.toLowerCase().includes(needle)),
    );
  }, [category, partners, query, savedOnly, favourites]);
  const activeOrigin = enabled ? origin : null;
  const { items: filtered, unavailableCount } = useMemo(() =>
    applyDiscoveryRadius(matching, activeOrigin, radiusKm, nearestFirst),
  [matching, activeOrigin, radiusKm, nearestFirst]);

  return (
    <>
      <label className="rewards-search">
        <Search size={20} aria-hidden />
        <span className="sr-only">Search places and offers</span>
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search coffee, food, wellbeing…" />
      </label>
      <div className="rewards-chips" aria-label="Filter by category">
        {categories.map((item) => <button key={item} aria-pressed={category === item} className={category === item ? "is-active" : ""} onClick={() => setCategory(item)}>{item}</button>)}
      </div>
      {enabled ? <section className={styles.panel} aria-label="Discover nearby places" aria-describedby={locationHelpId}>
        <div className={styles.heading}><strong>Find places near you</strong><p id={locationHelpId}>Optional. Your location stays in memory on this page and is cleared when you leave. Distances are approximate straight lines.</p></div>
        <div className={styles.controls}>
          <button type="button" onClick={useMyLocation} disabled={locating} className={styles.locate}><LocateFixed size={18} aria-hidden />{locating ? "Finding location…" : origin ? "Update my location" : "Use my location"}</button>
          <label>Radius<select aria-label="Radius" value={radiusKm ?? "all"} disabled={!origin || locating} onChange={(event) => setRadiusKm(event.target.value === "all" ? null : Number(event.target.value))}>
            <option value="all">All distances</option>{[1, 3, 5, 10, 25].map((km) => <option key={km} value={km}>Within {km} km</option>)}
          </select></label>
          <label>Sort by<select aria-label="Sort by" value={nearestFirst ? "nearest" : "catalogue"} disabled={!origin || locating} onChange={(event) => setNearestFirst(event.target.value === "nearest")}>
            <option value="catalogue">Catalogue order</option><option value="nearest">Nearest first</option>
          </select></label>
          {origin || locating || locationStatus ? <button type="button" className={styles.clear} onClick={clearLocation}>Clear location</button> : null}
        </div>
        <p role="status" aria-live="polite" aria-atomic="true" className={styles.status}>{locationStatus || "Browse all offers, or use your location to explore nearby."}{origin ? ` ${filtered.length} ${filtered.length === 1 ? "place matches" : "places match"} your filters.` : ""}</p>
        {origin && unavailableCount > 0 ? <p className={styles.note}>{unavailableCount} {unavailableCount === 1 ? "place has" : "places have"} no venue coordinates. {radiusKm !== null ? "Excluded while a radius is selected; choose All distances to include them." : nearestFirst ? "Included after places with known distances." : "Still included in all distances."}</p> : null}
      </section> : null}
      <div className="rewards-chips">
        <button aria-pressed={savedOnly} disabled={initialFavourites === null} className={savedOnly ? "is-active" : ""} onClick={() => setSavedOnly(!savedOnly)}>Saved places</button>
      </div>
      {initialFavourites === null && partners.length > 0 ? <p role="status">Saved places are unavailable. Refresh to try again.</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      <div className="rewards-place-grid">
        {filtered.map(({ partner, distanceKm }) => (
          <article key={partner.slug}>
          <Link className="rewards-place-card" href={partner.href}>
            <span className="rewards-place-card__art is-logo" style={{ background: partner.tint }}>{partner.officialBrand?.logoUrl ? <img src={partner.officialBrand.logoUrl} alt={`${partner.name} official logo`} /> : <span className="rewards-partner-wordmark">{partner.name}</span>}</span>
            <span className="rewards-place-card__body">
              <span className="rewards-place-card__meta">{partner.category} · {activeOrigin ? discoveryDistanceLabel(distanceKm) : partner.distance}</span>
              <strong>{partner.name}</strong>
              <b>{partner.headline}</b>
              <span>{partner.area}</span>
              {partner.google?.openNow !== undefined ? <span className={partner.google.openNow ? "is-open" : "is-closed"}>{partner.google.openNow ? "Open now" : "Closed now"}{partner.google.rating ? ` · ${partner.google.rating.toFixed(1)} ★` : ""}</span> : null}
            </span>
            <ArrowUpRight size={20} />
          </Link>
          <div className="rewards-chips">
            {partner.saveable ? (
            <button aria-label={`${favourites.includes(partner.slug) ? "Unsave" : "Save"} ${partner.name}`} aria-pressed={favourites.includes(partner.slug)} disabled={pending !== null || initialFavourites === null} onClick={() => toggleFavourite(partner.slug)}>
              <Heart size={16} aria-hidden fill={favourites.includes(partner.slug) ? "currentColor" : "none"} /> {pending === partner.slug ? "Saving…" : favourites.includes(partner.slug) ? "Saved" : "Save place"}
            </button>
            ) : <span>Open offer · no points needed</span>}
          </div>
          </article>
        ))}
      </div>
      {filtered.length === 0 ? <div className="rewards-empty"><strong>{partners.length === 0 ? "No partners available yet" : savedOnly ? "No saved places match" : "No matches yet"}</strong><p>{partners.length === 0 ? "Published partners and their offers will appear here when available." : activeOrigin && radiusKm !== null ? "Try a wider radius or All distances, or adjust your saved, category and search filters." : savedOnly ? "Save a place to find it here, or adjust your filters." : "Try another category or a broader search."}</p></div> : null}
    </>
  );
}
