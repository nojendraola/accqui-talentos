import Link from "next/link";
import type { CSSProperties } from "react";
import { CalendarDays, MapPin, Ticket } from "lucide-react";
import { catalogueSource, listCatalogueEvents } from "@/lib/events/catalogue";
import type { PreviewEvent } from "@/lib/events/preview-fixtures";

function formatPrice(pence: number): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    minimumFractionDigits: pence % 100 === 0 ? 0 : 2,
  }).format(pence / 100);
}

function formatWhen(event: PreviewEvent): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: event.timezone,
  }).format(new Date(event.startsAt));
}

function EventCard({ event }: { event: PreviewEvent }) {
  const artwork: CSSProperties = {
    backgroundColor: event.artwork[0],
    backgroundImage: event.artworkUrl
      ? `linear-gradient(180deg, transparent 35%, rgba(6, 12, 31, .78)), url("${event.artworkUrl}")`
      : `linear-gradient(145deg, ${event.artwork[0]}, ${event.artwork[1]})`,
  };

  return (
    <article className="rh-event-card">
      <div className="rh-event-card__art" style={artwork} aria-hidden="true">
        <span>Accqui Events</span>
        <b>£0 booking fee</b>
      </div>
      <div className="rh-event-card__body">
        <h3>{event.title}</h3>
        <p>{event.strapline}</p>
        <dl>
          <div>
            <dt><CalendarDays size={15} aria-hidden="true" /> When</dt>
            <dd>{formatWhen(event)}</dd>
          </div>
          <div>
            <dt><MapPin size={15} aria-hidden="true" /> Where</dt>
            <dd>{event.venueName}, {event.city}</dd>
          </div>
        </dl>
        <div className="rh-event-card__foot">
          <span>From <strong>{formatPrice(event.regularPence)}</strong></span>
          <Link href={`/app/events/${event.id}`}>View event <span aria-hidden="true">→</span></Link>
        </div>
      </div>
    </article>
  );
}

export async function HomepageEvents() {
  if (catalogueSource() !== "service") {
    return (
      <div className="rh-events-empty" data-event-catalogue="not-connected">
        <Ticket size={28} aria-hidden="true" />
        <div>
          <h3>The events are coming. The booking fee isn’t.</h3>
          <p>Every published Accqui ticket comes with a £0 Accqui booking fee.</p>
        </div>
        <Link href="/auth/signup?next=/app/events">Join to hear first</Link>
      </div>
    );
  }

  let events: PreviewEvent[] | null = null;
  try {
    events = (await listCatalogueEvents()).slice(0, 3);
  } catch {
    // The public homepage remains useful when the Events service is unavailable.
  }

  if (events === null) {
    return (
      <div className="rh-events-empty" data-event-catalogue="unavailable" role="status">
        <Ticket size={28} aria-hidden="true" />
        <div>
          <h3>Events are taking a moment to load.</h3>
          <p>The rest of Accqui is available. Try the events page again shortly.</p>
        </div>
        <Link href="/app/events">Try events</Link>
      </div>
    );
  }

  if (events.length === 0) {
    return (
      <div className="rh-events-empty" data-event-catalogue="empty">
        <Ticket size={28} aria-hidden="true" />
        <div>
          <h3>No events are on sale right now.</h3>
          <p>Published Accqui events will appear here as soon as tickets are available.</p>
        </div>
        <Link href="/auth/signup?next=/app/events">Join to hear first</Link>
      </div>
    );
  }

  return (
    <div className="rh-events-grid" data-event-catalogue="live">
      {events.map((event) => <EventCard event={event} key={event.id} />)}
    </div>
  );
}
