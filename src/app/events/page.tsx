import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarDays, CalendarX2, MapPin, Sparkles, Ticket } from "lucide-react";
import { catalogueSource, listCatalogueEvents } from "@/lib/events/catalogue";
import {
  artworkStyle,
  formatEventTime,
  formatPence,
  isOnSale,
  remaining,
  type PreviewEvent,
} from "@/lib/events/preview-fixtures";

export const metadata: Metadata = {
  title: "Discover events",
  description: "Discover and book Accqui events with clear prices and no booking fee.",
};

function availability(event: PreviewEvent) {
  if (event.status === "SALES_CLOSED") return { tone: "closed", label: "Sales closed" };
  const left = remaining(event);
  if (left === 0) return { tone: "sold", label: "Sold out" };
  if (left <= 10) return { tone: "low", label: `Only ${left} left` };
  return { tone: "ok", label: "Tickets available" };
}

function PublicEventCard({ event }: { event: PreviewEvent }) {
  const state = availability(event);
  return (
    <Link href={`/events/${event.id}`} className={`ev-card${isOnSale(event) ? "" : " is-unavailable"}`}>
      <div className="ev-card__art" style={artworkStyle(event)} aria-hidden>
        <span className={`ev-pill ev-pill--${state.tone}`}>{state.label}</span>
      </div>
      <div className="ev-card__body">
        <span className="sr-only">Availability: {state.label}.</span>
        <p className="ev-card__eyebrow">{event.city}</p>
        <h2>{event.title}</h2>
        <p className="ev-card__strap">{event.strapline}</p>
        <div className="ev-meta">
          <div><CalendarDays size={15} aria-hidden />{formatEventTime(event.startsAt)}</div>
          <div><MapPin size={15} aria-hidden />{event.venueName}</div>
        </div>
        <div className="ev-card__foot">
          <span className="ev-card__price">{formatPence(event.regularPence)} <span>per ticket</span></span>
          <span className="ev-card__open">View event <ArrowRight size={16} aria-hidden /></span>
        </div>
      </div>
    </Link>
  );
}

export default async function PublicEventsPage() {
  const events = await listCatalogueEvents();
  const available = events.filter(isOnSale);

  return (
    <>
      <section className="ev-public-hero">
        <div className="ev-public-hero__copy">
          <span className="ev-public-kicker"><Sparkles size={14} aria-hidden /> Accqui Events</span>
          <h1>Find your next <em>good night.</em></h1>
          <p>
            Discover events worth leaving the house for. One clear ticket price,
            secure checkout and no surprise booking fee.
          </p>
          <div className="ev-public-hero__actions">
            <Link className="ev-cta" href="#live-events">See what&rsquo;s on <ArrowRight size={17} aria-hidden /></Link>
            <Link className="ev-cta ev-cta--ghost" href="/app/events/tickets">Account tickets</Link>
          </div>
        </div>
        <div className="ev-public-hero__visual" aria-hidden>
          <span>LIVE</span>
          <Ticket size={52} strokeWidth={1.35} />
          <strong>No booking fee.</strong>
          <small>Just the price you see.</small>
        </div>
      </section>

      <div className="ev-public-marquee" aria-hidden>
        <span>LOCAL EVENTS</span><i>✦</i><span>SECURE CHECKOUT</span><i>✦</i><span>NO BOOKING FEE</span><i>✦</i><span>INSTANT TICKETS</span>
      </div>

      <section className="ev-public-list" id="live-events">
        <div className="ev-public-sectionhead">
          <div><span>What&rsquo;s on</span><h2>Events to book now.</h2></div>
          <p>{available.length} {available.length === 1 ? "event" : "events"} currently on sale</p>
        </div>

        {events.length > 0 ? (
          <div className="ev-grid">{events.map((event) => <PublicEventCard key={event.id} event={event} />)}</div>
        ) : (
          <div className="ev-state">
            <CalendarX2 size={34} aria-hidden />
            <h2>More events are on the way.</h2>
            <p>There is nothing on sale right now. Check back soon for the next Accqui event.</p>
          </div>
        )}

        {catalogueSource() === "fixtures" ? (
          <p className="ev-note" role="note">Preview catalogue — these events cannot be purchased.</p>
        ) : null}
      </section>

      <section className="ev-public-promise">
        <span><Ticket size={20} aria-hidden /></span>
        <div><p>Simple ticketing</p><h2>The price on the event is the price you pay.</h2></div>
        <p>No consumer booking fee. Guests receive a private ticket link by email; signed-in customers also keep tickets in their Accqui account.</p>
      </section>
    </>
  );
}
