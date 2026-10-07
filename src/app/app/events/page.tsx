// Events listing — the entry point of the customer journey.
//
// Availability shown here is ADVISORY, exactly as the architecture contract
// requires. "3 left" is a snapshot; the only number that decides whether a
// ticket exists is the conditional counter update inside the reserving SQL
// transaction, which does not exist yet. Nothing on this page may ever be
// treated as a reservation.

import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CalendarDays, MapPin, Ticket, CalendarX2 } from "lucide-react";
import {
  formatEventTime,
  artworkStyle,
  formatPence,
  isOnSale,
  remaining,
  saleState,
  type PreviewEvent,
} from "@/lib/events/preview-fixtures";
import { catalogueSource, listCatalogueEvents } from "@/lib/events/catalogue";

export const metadata: Metadata = { title: "Events near you" };

/** A low-stock warning is only honest above zero and below a threshold a human
 *  would call "nearly gone". It never appears for a sold-out or closed event,
 *  which have their own, unambiguous states. */
function availability(event: PreviewEvent) {
  const state = saleState(event);
  if (state.kind !== "on_sale") return { tone: state.kind === "sold_out" ? "sold" as const : "closed" as const, label: state.label };
  const left = remaining(event);
  if (left === 0) return { tone: "sold" as const, label: "Sold out" };
  if (left <= 10) return { tone: "low" as const, label: `Only ${left} left` };
  return { tone: "ok" as const, label: "Available" };
}

function EventCard({ event }: { event: PreviewEvent }) {
  const state = availability(event);
  const saleable = isOnSale(event);

  return (
    <Link
      href={`/app/events/${event.id}`}
      className={saleable ? "ev-card" : "ev-card is-unavailable"}
    >
      <div
        className="ev-card__art"
        style={artworkStyle(event)}
        aria-hidden
      >
        <span className={`ev-pill ev-pill--${state.tone}`}>{state.label}</span>
      </div>
      <div className="ev-card__body">
        <h2>{event.title}</h2>
        <p className="ev-card__strap">{event.strapline}</p>
        <div className="ev-meta">
          <div>
            <CalendarDays size={15} aria-hidden />
            {formatEventTime(event.startsAt)}
          </div>
          <div>
            <MapPin size={15} aria-hidden />
            {event.venueName}, {event.city}
          </div>
        </div>
        <div className="ev-card__foot">
          <span className="ev-card__price">
            {formatPence(event.regularPence)} <span>per ticket</span>
          </span>
          <span className="ev-pill ev-pill--closed">
            {saleable ? "View" : state.label}
          </span>
        </div>
      </div>
    </Link>
  );
}

/** The skeleton shown while the catalogue resolves.
 *
 *  It lives here rather than in a segment-level `loading.tsx` on purpose. A
 *  `loading.tsx` at /app/events would also wrap the [eventId] detail route, and
 *  streaming its shell commits a 200 before the detail page can call
 *  notFound() — an unknown event then returned not-found markup under a 200.
 *  Scoping the boundary to this list keeps the loading state and leaves the
 *  sibling route free to answer 404 properly. */
function EventsSkeleton() {
  return (
    <div className="ev-grid" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading events</span>
      {[0, 1, 2].map((key) => (
        <div className="ev-skel" key={key}>
          <div className="ev-skel__art" />
          <div className="ev-skel__body">
            <div className="ev-skel__line ev-skel__line--md" />
            <div className="ev-skel__line ev-skel__line--sm" />
            <div className="ev-skel__line ev-skel__line--sm" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Async so the Suspense boundary above is real. Today it resolves instantly
 *  from fixtures; the shape is what a Cloud Run catalogue fetch will need. */
async function EventsList() {
  const events = await listCatalogueEvents();
  return (
    <div className="ev-grid">
      {events.map((event) => (
        <EventCard key={event.id} event={event} />
      ))}
    </div>
  );
}

export default async function EventsListingPage() {
  const events = await listCatalogueEvents();

  if (events.length === 0) {
    return (
      <>
        <div className="ev-head">
          <span>Partners · Events</span>
          <h1>Events near you</h1>
        </div>
        <div className="ev-state">
          <CalendarX2 size={30} aria-hidden />
          <h2>No events on sale right now</h2>
          <p>
            When an Accqui partner puts tickets on sale in your area, they will appear
            here. There is nothing to book at the moment.
          </p>
          <Link className="ev-cta ev-cta--ghost" href="/app/discover">
            Explore local partners
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="ev-head">
        <span>Partners · Events</span>
        <h1>Events near you</h1>
        <p>
          Tickets Accqui has bought and resells directly. Pay with card, and use your
          Accqui Points to bring the price down. There is no booking fee.
        </p>
      </div>

      <Suspense fallback={<EventsSkeleton />}>
        <EventsList />
      </Suspense>

      <p className="ev-note" style={{ marginTop: 18 }}>
        <Ticket size={13} style={{ verticalAlign: -2, marginRight: 5 }} aria-hidden />
        Availability is indicative and is confirmed when you check out.{" "}
        {catalogueSource() === "service"
          ? "These events are read live from the Events service database."
          : "These events are hard-coded samples; no database is connected."}
      </p>
    </>
  );
}
