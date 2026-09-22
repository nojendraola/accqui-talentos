// Every event Accqui staff manage, in every state.
//
// Reads `GET /v1/staff/events`, which reads the events TABLE — not the
// published view the customer listing uses. A draft belongs here and must never
// appear there, and the two screens read different things for that reason
// rather than sharing one query with a filter.

import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, Clock, MapPin, Plus } from "lucide-react";
import { formatEventWhen, formatPence } from "@/lib/events/preview-fixtures";
import { AdministrationError, listEvents, type StaffEvent } from "@/lib/events/administration/server";

export const metadata: Metadata = { title: "Events" };
export const dynamic = "force-dynamic";

/** Status is the event's own lifecycle, said plainly. It is never softened:
 *  "Draft" must not look like "on sale" at a glance, because the difference is
 *  whether customers can find it. */
const STATUS: Record<StaffEvent["status"], { label: string; tone: string }> = {
  DRAFT: { label: "Draft", tone: "ev-pill" },
  PUBLISHED: { label: "On sale", tone: "ev-pill ev-pill--ok" },
  SALES_CLOSED: { label: "Sales closed", tone: "ev-pill ev-pill--closed" },
  CANCELLED: { label: "Cancelled", tone: "ev-pill ev-pill--sold" },
};

export default async function EventAdministrationListPage() {
  let events: readonly StaffEvent[];
  try {
    events = await listEvents();
  } catch (error) {
    return (
      <main className="ev-admin__main">
        <div className="ev-head">
          <h1>Events</h1>
        </div>
        <p className="ev-state ev-state--error">
          {error instanceof AdministrationError
            ? error.message
            : "The Events service could not be reached."}
        </p>
      </main>
    );
  }

  return (
    <main className="ev-admin__main">
      <div className="ev-head">
        <span>Accqui event administration</span>
        <h1>Events</h1>
        <p>
          Every event, in every state. Customers only ever see the ones on sale.
        </p>
      </div>

      <p>
        <Link className="ev-cta" href="/staff/event-administration/new">
          <Plus size={16} aria-hidden /> Create an event
        </Link>{" "}
        <Link className="ev-cta ev-cta--ghost" href="/staff/event-administration/attention">
          Needs attention
        </Link>
      </p>

      {events.length === 0 ? (
        <p className="ev-state">No events yet. Create the first one.</p>
      ) : (
        <ul className="ev-admin__list">
          {events.map((event) => {
            const status = STATUS[event.status] ?? { label: event.status, tone: "ev-pill" };
            const schedule = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
            return (
              <li key={event.id} className="ev-panel ev-admin__row">
                <div className="ev-admin__rowhead">
                  <h2>
                    <Link href={`/staff/event-administration/${event.id}`}>{event.title}</Link>
                  </h2>
                  <span className={status.tone}>{status.label}</span>
                </div>
                <p className="ev-meta">
                  <CalendarDays size={15} aria-hidden /> {schedule.date}
                  {" · "}
                  <Clock size={15} aria-hidden /> {schedule.time}
                  {" · "}
                  <MapPin size={15} aria-hidden /> {event.venue.name}, {event.venue.city}
                </p>
                <dl className="ev-facts">
                  <div>
                    <dt>Regular price</dt>
                    <dd>{formatPence(event.regularPence)}</dd>
                  </div>
                  <div>
                    <dt>Minimum selling price</dt>
                    <dd>{formatPence(event.minimumPence)}</dd>
                  </div>
                  <div>
                    <dt>Accqui allocation</dt>
                    {/* Held and sold are shown beside the allocation because they
                        are the numbers an allocation change is refused against. */}
                    <dd>
                      {event.allocation} ({event.committed} sold, {event.held} held,{" "}
                      {event.remaining} left)
                    </dd>
                  </div>
                </dl>
                <p className="ev-note">
                  <Link href={`/staff/event-administration/${event.id}`}>Manage</Link>
                  {" · "}
                  <Link href={`/staff/event-administration/${event.id}/orders`}>
                    Orders and tickets
                  </Link>
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
