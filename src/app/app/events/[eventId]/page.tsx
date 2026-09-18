// Event details — venue, date, entry conditions, availability and price.
//
// The facts a customer needs to decide whether to buy, stated plainly: what it
// is, where, when (in the venue's timezone, with the zone shown), what the entry
// conditions are, and how many tickets Accqui still holds. Allocation is
// Accqui's own purchased block, never the venue's capacity.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock,
  Info,
  MapPin,
  Ticket,
} from "lucide-react";
import {
  formatEventWhen,
  artworkStyle,
  formatPence,
  isOnSale,
  purchasableQuantity,
  remaining,
} from "@/lib/events/preview-fixtures";
import { findCatalogueEvent, listCatalogueEvents } from "@/lib/events/catalogue";
import { inProgressOrders, memberPointsBalance } from "@/lib/events/reservations";
import { CheckoutsInProgress } from "@/components/events/CheckoutsInProgress";
import { BookingPanel, type PanelPoints } from "./BookingPanel";

type Props = { params: Promise<{ eventId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const event = await findCatalogueEvent((await params).eventId);
  return { title: event ? event.title : "Event" };
}

// No generateStaticParams, deliberately: the real catalogue is served from Cloud
// SQL through Cloud Run and must never be prerendered from a build-time list,
// because availability changes by the second.
//
// MEASURED, and the reason this segment has no loading.tsx of its own: a
// `loading.tsx` at the /app/events segment forces Next to stream the shell
// immediately, which commits a 200 status line BEFORE this page runs. An
// unknown event id then rendered the not-found UI under a 200 response. With
// the segment-level loading file removed (the listing keeps its skeleton
// through its own Suspense boundary instead), `notFound()` here produces a real
// 404 again — verified by request, not assumed.
export const dynamic = "force-dynamic";

export default async function EventDetailPage({ params }: Props) {
  const { eventId } = await params;
  const event = await findCatalogueEvent(eventId);
  if (!event) notFound();

  const left = remaining(event);
  const onSale = isOnSale(event);
  // When it happens, in the VENUE'S zone, with the day stated once. A same-day
  // event reads "14:00 — 20:00 GMT"; one that runs past midnight names the
  // second day, which is the only time that repetition helps.
  const when = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
  // What the member can actually spend, read through the booking service from
  // the Rewards seam — or, with no service, the LABELLED sample. A failed read
  // is "unavailable", never the sample figure.
  const balance = await memberPointsBalance();
  const points: PanelPoints = balance.mode === "live"
    ? { mode: "live", available: balance.available, held: balance.held }
    : balance;
  const pending = (await inProgressOrders(event.id)) ?? [];
  const otherEvents = (await listCatalogueEvents()).filter((item) => item.id !== event.id && isOnSale(item));

  return (
    <>
      <Link className="ev-back" href="/app/events">
        <ArrowLeft size={16} aria-hidden /> All events
      </Link>

      <div className="ev-detail" style={{ marginTop: 12 }}>
        <div className="ev-detail__main">
          <CheckoutsInProgress eventId={event.id} orders={pending} />
          <div
            className="ev-hero"
            style={artworkStyle(event)}
            aria-hidden
          />

          <div className="ev-head" style={{ marginBottom: 0 }}>
            <span>{event.city}</span>
            <h1>{event.title}</h1>
            <p>{event.strapline}</p>
          </div>

          {event.status === "SOLD_OUT" || left === 0 ? (
            <div className="ev-banner ev-banner--sold" role="status">
              <Info size={17} aria-hidden />
              <div>
                <b>Sold out.</b> Accqui&rsquo;s allocation for this event has gone. The
                venue may still have tickets of its own — that is nothing Accqui can see
                or sell.
              </div>
            </div>
          ) : null}

          {event.status === "SALES_CLOSED" ? (
            <div className="ev-banner ev-banner--closed" role="status">
              <Info size={17} aria-hidden />
              <div>
                <b>Sales have closed</b> for this event. The door list is final. If you
                already have tickets, they are still valid and are in{" "}
                <Link href="/app/events/tickets">My tickets</Link>.
              </div>
            </div>
          ) : null}

          <section className="ev-panel">
            <h2>Event details</h2>
            <dl className="ev-facts">
              <div>
                <CalendarDays size={17} aria-hidden />
                <div>
                  <dt>Date</dt>
                  {/* Stated once. `when.time` repeats the day only when the
                      event actually runs past midnight. */}
                  <dd>{when.date}</dd>
                </div>
              </div>
              <div>
                <Clock size={17} aria-hidden />
                <div>
                  <dt>Doors</dt>
                  <dd>{when.time}</dd>
                </div>
              </div>
              <div>
                <MapPin size={17} aria-hidden />
                <div>
                  <dt>Venue</dt>
                  <dd>
                    {event.venueName}
                    <br />
                    {event.venueAddress}, {event.city}
                  </dd>
                </div>
              </div>
              <div>
                <Ticket size={17} aria-hidden />
                <div>
                  <dt>Accqui allocation</dt>
                  <dd>
                    {left} of {event.allocation} remaining
                    <br />
                    <span style={{ color: "var(--ev-muted)", fontSize: "0.85rem" }}>
                      Accqui&rsquo;s own tickets, not the venue&rsquo;s total capacity.
                    </span>
                  </dd>
                </div>
              </div>
            </dl>
          </section>

          <section className="ev-panel">
            <h2>About this event</h2>
            <p>{event.description}</p>
          </section>

          <section className="ev-panel">
            <h2>Entry conditions</h2>
            <ul className="ev-conditions">
              {event.entryConditions.map((condition) => (
                <li key={condition}>
                  <CheckCircle2 size={15} aria-hidden />
                  {condition}
                </li>
              ))}
            </ul>
          </section>

          {!onSale && otherEvents.length > 0 ? (
            <section className="ev-panel">
              <h2>On sale now</h2>
              <ul className="ev-lines">
                {otherEvents.slice(0, 3).map((item) => (
                  <li key={item.id}>
                    <span>
                      <Link href={`/app/events/${item.id}`}>{item.title}</Link>
                    </span>
                    <span>
                      <b>{formatPence(item.regularPence)}</b>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        {/* useSearchParams needs a Suspense boundary during prerender. */}
        <Suspense fallback={<aside className="ev-booking" aria-busy="true" />}>
          <BookingPanel
            eventId={event.id}
            regularPence={event.regularPence}
            minimumPence={event.minimumPence}
            remainingTickets={purchasableQuantity(event)}
            points={points}
            onSale={onSale}
          />
        </Suspense>
      </div>
    </>
  );
}
