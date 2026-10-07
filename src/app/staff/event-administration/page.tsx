// Every event Accqui staff manage, in every state.
//
// Reads `GET /v1/staff/events`, which reads the events TABLE — not the
// published view the customer listing uses. A draft belongs here and must never
// appear there, and the two screens read different things for that reason
// rather than sharing one query with a filter.

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarDays, Clock, MapPin, Plus, Ticket } from "lucide-react";
import { formatEventWhen, formatPence, saleState } from "@/lib/events/preview-fixtures";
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

  const sale = (event: StaffEvent) => saleState({ ...event, allocationSold: event.allocation - event.remaining });
  const onSale = events.filter((event) => sale(event).kind === "on_sale").length;
  const drafts = events.filter((event) => event.status === "DRAFT").length;
  const available = events
    .filter((event) => sale(event).kind === "on_sale")
    .reduce((total, event) => total + event.remaining, 0);

  return (
    <main className="ev-admin__main">
      <div className="ev-head">
        <span>Accqui event administration</span>
        <h1>Events</h1>
        <p>Prepare each event privately, check its allocation and details, then put it on sale when it is ready.</p>
      </div>

      <div className="ev-admin__actions">
        <Link className="ev-cta" href="/staff/event-administration/new">
          <Plus size={16} aria-hidden /> Create an event
        </Link>{" "}
        <Link className="ev-cta ev-cta--ghost" href="/staff/event-administration/attention">
          Needs attention
        </Link>
        <Link className="ev-cta ev-cta--ghost" href="/events">
          View public events <ArrowRight size={16} aria-hidden />
        </Link>
      </div>

      <section className="ev-admin__summary" aria-label="Event publication summary">
        <article><span>On sale</span><strong>{onSale}</strong><small>Visible to customers</small></article>
        <article><span>Drafts</span><strong>{drafts}</strong><small>Private until published</small></article>
        <article><span>Tickets left</span><strong>{available}</strong><small>Across live Accqui allocations</small></article>
      </section>

      {events.length === 0 ? (
        <section className="ev-state ev-admin__empty">
          <Ticket size={25} aria-hidden />
          <h2>Create the first live experience</h2>
          <p>Add the customer-facing details and ticket allocation as a private draft. Nothing appears publicly until you publish it.</p>
          <Link className="ev-cta" href="/staff/event-administration/new"><Plus size={16} aria-hidden /> Create event draft</Link>
        </section>
      ) : (
        <ul className="ev-admin__list">
          {events.map((event) => {
            const status = event.status === "PUBLISHED" ? { label: sale(event).label, tone: sale(event).kind === "on_sale" ? "ev-pill ev-pill--ok" : "ev-pill ev-pill--closed" } : STATUS[event.status] ?? { label: event.status, tone: "ev-pill" };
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
