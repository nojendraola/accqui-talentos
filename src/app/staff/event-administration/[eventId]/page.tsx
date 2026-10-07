// One event: what it says, what it costs, how many Accqui has, and whether it
// is on sale.
//
// Ordered the way the decisions are actually made: what state it is in and what
// that means for customers, then the allocation (the number with other people's
// tickets behind it), then the details, then the artwork, then what has been
// done to it. Every form carries the version it was rendered from, so two
// administrators cannot silently overwrite each other.

import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { notFound } from "next/navigation";
import { CalendarDays, Clock, MapPin, Ticket } from "lucide-react";
import { formatEventWhen, formatPence, saleState } from "@/lib/events/preview-fixtures";
import { readAdministration } from "@/lib/events/administration/read-state";
import { AdminForm } from "@/components/events/staff/AdminForm";
import { EventFields, PricingFields } from "@/components/events/staff/EventFields";
import {
  AdministrationError, getEvent, listAudit, type StaffEvent,
} from "@/lib/events/administration/server";
import { artworkStoreAvailable, artworkUrl } from "@/lib/events/administration/artwork";
import {
  setAllocationAction, transitionAction, updateEventAction, uploadArtworkAction,
} from "../actions";

export const metadata: Metadata = { title: "Manage event" };
export const dynamic = "force-dynamic";

/** What this status means for a customer, in the customer's terms. An
 *  administrator's question is almost always "can people buy this right now",
 *  and the enum name alone does not answer it. */
function meaning(event: StaffEvent): { label: string; tone: string; note: string } {
  switch (event.status) {
    case "DRAFT":
      return {
        label: "Draft", tone: "ev-pill",
        note: "Not published. Customers cannot find this event or open its page.",
      };
    case "PUBLISHED": {
      const sale = saleState({ ...event, allocationSold: event.allocation - event.remaining });
      return {
        label: sale.label, tone: sale.kind === "on_sale" ? "ev-pill ev-pill--ok" : "ev-pill ev-pill--closed",
        note: sale.message,
      };
    }
    case "SALES_CLOSED":
      return {
        label: "Sales closed", tone: "ev-pill ev-pill--closed",
        note: "No new checkout can start. Tickets already bought are unaffected.",
      };
    default:
      return {
        label: "Cancelled", tone: "ev-pill ev-pill--sold",
        note: "This event is cancelled and can no longer be edited.",
      };
  }
}

export default async function ManageEventPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const { eventId } = await params;
  const { created } = await searchParams;

  let event: StaffEvent;
  try {
    event = await getEvent(eventId);
  } catch (error) {
    if (error instanceof AdministrationError && error.status === 404) notFound();
    throw error;
  }
  const { data: audit, problem: auditProblem } = await readAdministration(() => listAudit(eventId), "Event history");
  // Both ends, in the venue's zone. Until now this page showed only the start,
  // so an administrator who set an event to run 14:00–20:00 could not see the
  // 20:00 anywhere except by opening the edit form.
  const schedule = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
  const state = meaning(event);
  const artwork = event.artworkObject ? artworkUrl(event.artworkObject) : null;
  const editable = event.status !== "CANCELLED";

  return (
    <main className="ev-admin__main">
      <p className="ev-back">
        <Link href="/staff/event-administration">← Events</Link>
      </p>

      {created ? (
        <p className="ev-banner ev-banner--ok" role="status">
          Draft created. Add the artwork, check the details, then publish when it is ready.
        </p>
      ) : null}

      <div className="ev-head">
        <span>Accqui event administration</span>
        <h1>{event.title}</h1>
        <p className="ev-meta">
          <CalendarDays size={15} aria-hidden /> {schedule.date}
          {" · "}
          <Clock size={15} aria-hidden /> {schedule.time}
          {" · "}
          <MapPin size={15} aria-hidden /> {event.venue.name}, {event.venue.city}
        </p>
      </div>

      {/* 1. State ─────────────────────────────────────────────────────────── */}
      <section className="ev-panel" aria-labelledby="h-state">
        <h2 id="h-state">Status</h2>
        <p>
          <span className={state.tone} data-testid="status">{state.label}</span>
        </p>
        <p className="ev-note">{state.note}</p>

        {event.status === "DRAFT" ? (
          <AdminForm action={transitionAction} submitLabel="Publish" pendingLabel="Publishing…"
            confirm="I understand that customers will be able to find this event and buy tickets."
            testId="publish-event">
            <input type="hidden" name="eventId" value={event.id} />
            <input type="hidden" name="to" value="PUBLISHED" />
            <input type="hidden" name="expectedVersion" value={event.version} />
            {event.allocation === 0 ? (
              <p className="ev-note ev-note--error">
                Set an allocation above zero first — an event cannot be published with
                no tickets.
              </p>
            ) : null}
          </AdminForm>
        ) : null}

        {event.status === "PUBLISHED" ? (
          <AdminForm action={transitionAction} submitLabel="Close sales" tone="ghost"
            pendingLabel="Closing…"
            confirm="I understand that no new checkout can start after this. Tickets already bought are unaffected."
            testId="close-sales">
            <input type="hidden" name="eventId" value={event.id} />
            <input type="hidden" name="to" value="SALES_CLOSED" />
            <input type="hidden" name="expectedVersion" value={event.version} />
          </AdminForm>
        ) : null}

        <p className="ev-note">
          Cancelling an event is not available here. For a cancellation or a refund,
          email <a href="mailto:support@accqui.com">support@accqui.com</a>.
        </p>
      </section>

      {/* 2. Allocation ───────────────────────────────────────────────────── */}
      <section className="ev-panel" aria-labelledby="h-allocation">
        <h2 id="h-allocation">Accqui allocation</h2>
        <dl className="ev-facts">
          <div><dt>Allocation</dt><dd data-testid="allocation">{event.allocation}</dd></div>
          <div><dt>Sold</dt><dd data-testid="committed">{event.committed}</dd></div>
          <div><dt>Held in checkout</dt><dd data-testid="held">{event.held}</dd></div>
          <div><dt>Left</dt><dd data-testid="remaining">{event.remaining}</dd></div>
        </dl>
        <p className="ev-note">
          How many tickets Accqui has, not the venue&rsquo;s capacity. It cannot be set
          below the {event.held + event.committed} already sold or held in a checkout —
          those tickets belong to customers.{" "}
          <Link href={`/staff/event-administration/${event.id}/orders`}>
            See the orders behind that number
          </Link>.
        </p>
        {editable ? (
          <AdminForm action={setAllocationAction} submitLabel="Set allocation"
            pendingLabel="Saving…" testId="set-allocation">
            <input type="hidden" name="eventId" value={event.id} />
            <div className="ev-field">
              <label className="ev-field__label" htmlFor="allocation">Tickets Accqui has</label>
              <input className="ev-admin__input" id="allocation" name="allocation" type="text"
                inputMode="numeric" defaultValue={String(event.allocation)} />
            </div>
          </AdminForm>
        ) : null}
      </section>

      {/* 3. Details ──────────────────────────────────────────────────────── */}
      <section className="ev-panel" aria-labelledby="h-details">
        <h2 id="h-details">Details</h2>
        {event.status === "PUBLISHED" ? (
          <p className="ev-note">
            This event is on sale. A change to the price or the floor takes effect for
            new bookings only: a customer part-way through checkout is refused and asked
            to start again, rather than being charged a price they never saw.
          </p>
        ) : null}
        {editable ? (
          <AdminForm action={updateEventAction} submitLabel="Save changes"
            pendingLabel="Saving…" testId="edit-event">
            <input type="hidden" name="eventId" value={event.id} />
            <input type="hidden" name="expectedVersion" value={event.version} />
            <EventFields event={event} />
            <PricingFields event={event} />
          </AdminForm>
        ) : (
          <p className="ev-note">A cancelled event cannot be edited.</p>
        )}
      </section>

      {/* 4. Artwork ──────────────────────────────────────────────────────── */}
      <section className="ev-panel" aria-labelledby="h-artwork">
        <h2 id="h-artwork">Official artwork</h2>
        {artwork ? (
          <Image className="ev-admin__artwork" src={artwork} alt={`Artwork for ${event.title}`}
            width={480} height={270} unoptimized data-testid="artwork" />
        ) : (
          <p className="ev-note">
            No artwork yet. The customer listing falls back to a colour derived from the
            event id.
          </p>
        )}
        {artworkStoreAvailable() && editable ? (
          <>
            <AdminForm action={uploadArtworkAction} submitLabel="Upload artwork"
              pendingLabel="Uploading…" testId="upload-artwork">
              <input type="hidden" name="eventId" value={event.id} />
              <input type="hidden" name="expectedVersion" value={event.version} />
              <div className="ev-field">
                <label className="ev-field__label" htmlFor="artwork">
                  PNG, JPEG or WebP, up to 5 MB
                </label>
                <input className="ev-admin__input" id="artwork" name="artwork" type="file"
                  accept="image/png,image/jpeg,image/webp" required />
              </div>
            </AdminForm>
            <p className="ev-note">
              <b>Development stand-in.</b> The image is stored on this machine and served
              by this preview, not by Cloud Storage. The event row records the object
              name the server chose, which is what the real storage will use.
            </p>
          </>
        ) : null}
      </section>

      {/* 5. History ──────────────────────────────────────────────────────── */}
      <section className="ev-panel" aria-labelledby="h-audit">
        <h2 id="h-audit">What has been done to this event</h2>
        <p className="ev-note">
          Every privileged change, and every refused attempt, recorded by the Events
          service in the same transaction as the change itself.
        </p>
        {auditProblem ? <p className="ev-note ev-note--error" role="alert">{auditProblem}</p> : !audit || audit.length === 0 ? (
          <p>Nothing recorded yet.</p>
        ) : (
          <table className="ev-admin__table" data-testid="audit">
            <thead>
              <tr><th>When</th><th>Who</th><th>Action</th><th>Outcome</th></tr>
            </thead>
            <tbody>
              {audit.map((entry, index) => (
                <tr key={`${entry.occurred_at}-${index}`}>
                  <td>{new Date(entry.occurred_at).toLocaleString("en-GB")}</td>
                  <td>{entry.actor_ref}</td>
                  <td>{entry.action}</td>
                  <td>{entry.outcome}{entry.reason ? ` — ${entry.reason}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <p className="ev-note">
        <Link href={`/staff/event-administration/${event.id}/orders`}>
          <Ticket size={15} aria-hidden /> Orders and tickets for this event
        </Link>
      </p>

      <p className="ev-note">
        Regular price {formatPence(event.regularPence)} · minimum{" "}
        {formatPence(event.minimumPence)} · version {event.version} · pricing version{" "}
        {event.pricingVersion}
      </p>
    </main>
  );
}
