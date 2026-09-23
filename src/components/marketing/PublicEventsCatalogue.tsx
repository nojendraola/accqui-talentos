"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, CalendarDays, MapPin, Search } from "lucide-react";
import { artworkStyle, formatEventTime, formatPence, remaining, type PreviewEvent } from "@/lib/events/preview-fixtures";

type DateFilter = "All dates" | "Next 7 days" | "Next 30 days";

export function PublicEventsCatalogue({ events, nowIso }: { events: readonly PreviewEvent[]; nowIso: string }) {
  const [query, setQuery] = useState("");
  const [city, setCity] = useState("All cities");
  const [date, setDate] = useState<DateFilter>("All dates");
  const cities = useMemo(() => ["All cities", ...new Set(events.map((event) => event.city))], [events]);
  const results = useMemo(() => events.filter((event) => {
    const q = query.trim().toLowerCase();
    const matchesQuery = !q || [event.title, event.strapline, event.venueName, event.city].join(" ").toLowerCase().includes(q);
    const matchesCity = city === "All cities" || event.city === city;
    const days = (new Date(event.startsAt).getTime() - new Date(nowIso).getTime()) / 86_400_000;
    const matchesDate = date === "All dates" || (date === "Next 7 days" ? days <= 7 : days <= 30);
    return matchesQuery && matchesCity && matchesDate;
  }), [city, date, events, nowIso, query]);
  return <>
    <div className="market-toolbar" aria-label="Filter live events"><label><Search size={17} aria-hidden /><span className="sr-only">Search events</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search events or venues" /></label><select aria-label="Filter by city" value={city} onChange={(event) => setCity(event.target.value)}>{cities.map((item) => <option key={item}>{item}</option>)}</select><select aria-label="Filter by date" value={date} onChange={(event) => setDate(event.target.value as DateFilter)}><option>All dates</option><option>Next 7 days</option><option>Next 30 days</option></select><span className="market-result-count" aria-live="polite">{results.length} {results.length === 1 ? "event" : "events"}</span></div>
    {results.length === 0 ? <div className="market-state"><Search size={26} aria-hidden /><h3>No events match those filters.</h3><p>Try another city, date or search.</p><button className="market-button market-button--line" type="button" onClick={() => { setQuery(""); setCity("All cities"); setDate("All dates"); }}>Clear filters</button></div> : <div className="market-event-grid" data-event-catalogue="live">{results.map((event) => <article className="market-event-card" key={event.id}><Link className="market-event-card__art" href={`/events/${event.id}`} style={artworkStyle(event)}><span>{remaining(event) <= 10 ? `Only ${remaining(event)} left` : "Tickets available"}</span><b>£0 booking fee</b></Link><div className="market-event-card__body"><span className="market-kicker">Live event</span><h2><Link href={`/events/${event.id}`}>{event.title}</Link></h2><p>{event.strapline}</p><dl><div><dt><CalendarDays size={15} aria-hidden /> When</dt><dd>{formatEventTime(event.startsAt)}</dd></div><div><dt><MapPin size={15} aria-hidden /> Where</dt><dd>{event.venueName}, {event.city}</dd></div></dl><div className="market-event-card__foot"><span>Tickets from <strong>{formatPence(event.regularPence)}</strong></span><Link className="market-button market-button--ink" href={`/events/${event.id}`}>View event <ArrowRight size={14} aria-hidden /></Link></div><small>Availability is confirmed at checkout. Eligible points savings appear after sign-in.</small></div></article>)}</div>}
  </>;
}
