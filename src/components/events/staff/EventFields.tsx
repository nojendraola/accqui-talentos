// The event's own details, as one set of inputs shared by create and edit.
//
// One component rather than two forms, so that a field added to creation cannot
// go missing from editing — the way a venue address or an entry condition
// silently becomes uneditable. The server action reads the same names in both
// cases and the service validates them identically.
//
// Times are rendered in the EVENT'S zone (`toZonedInput`), never the server's:
// opening an event and saving it without touching anything must not move its
// door time.

import { toZonedInput } from "@/lib/events/administration/time";
import type { StaffEvent } from "@/lib/events/administration/server";

/** The zones an Accqui event can plausibly be in. A short list, because a
 *  free-text zone is a typo waiting to publish an event an hour out; the
 *  service still validates whatever arrives against the platform's zone data. */
const TIMEZONES = [
  "Europe/London",
  "Europe/Dublin",
  "Europe/Paris",
  "Europe/Lisbon",
  "UTC",
];

export function EventFields({ event }: { event?: StaffEvent }) {
  const timezone = event?.timezone ?? "Europe/London";

  return (
    <>
      <div className="ev-field">
        <label className="ev-field__label" htmlFor="title">Title</label>
        <input className="ev-admin__input" id="title" name="title" type="text" required
          maxLength={200} defaultValue={event?.title ?? ""} />
      </div>

      <div className="ev-field">
        <label className="ev-field__label" htmlFor="description">Description</label>
        <textarea className="ev-admin__input" id="description" name="description" rows={4}
          maxLength={4000} defaultValue={event?.description ?? ""} />
        <p className="ev-note">
          The first sentence becomes the strapline on the customer listing.
        </p>
      </div>

      <fieldset className="ev-admin__group">
        <legend>Venue</legend>
        <div className="ev-field">
          <label className="ev-field__label" htmlFor="venueName">Venue name</label>
          <input className="ev-admin__input" id="venueName" name="venueName" type="text" required
            maxLength={200} defaultValue={event?.venue.name ?? ""} />
        </div>
        <div className="ev-field">
          <label className="ev-field__label" htmlFor="venueAddress">Address</label>
          <input className="ev-admin__input" id="venueAddress" name="venueAddress" type="text" required
            maxLength={300} defaultValue={event?.venue.address ?? ""} />
        </div>
        <div className="ev-field">
          <label className="ev-field__label" htmlFor="venueCity">Town or city</label>
          <input className="ev-admin__input" id="venueCity" name="venueCity" type="text" required
            maxLength={120} defaultValue={event?.venue.city ?? ""} />
        </div>
      </fieldset>

      <fieldset className="ev-admin__group">
        <legend>When</legend>
        <div className="ev-field">
          <label className="ev-field__label" htmlFor="timezone">Time zone</label>
          <select className="ev-admin__input" id="timezone" name="timezone" defaultValue={timezone}>
            {(TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES]).map((zone) => (
              <option key={zone} value={zone}>{zone}</option>
            ))}
          </select>
          <p className="ev-note">
            Every time below is the time at the venue, in this zone.
          </p>
        </div>
        <div className="ev-field">
          <label className="ev-field__label" htmlFor="startsAt">Starts</label>
          <input className="ev-admin__input" id="startsAt" name="startsAt" type="datetime-local"
            required defaultValue={toZonedInput(event?.startsAt, timezone)} />
        </div>
        <div className="ev-field">
          <label className="ev-field__label" htmlFor="endsAt">Ends</label>
          <input className="ev-admin__input" id="endsAt" name="endsAt" type="datetime-local"
            required defaultValue={toZonedInput(event?.endsAt, timezone)} />
        </div>
      </fieldset>

      <fieldset className="ev-admin__group">
        <legend>Entry conditions</legend>
        <div className="ev-field">
          <label className="ev-field__label" htmlFor="entryConditions">
            One condition per line
          </label>
          <textarea className="ev-admin__input" id="entryConditions" name="entryConditions" rows={4}
            defaultValue={(event?.entryConditions ?? []).join("\n")} />
          <p className="ev-note">
            Shown to customers before they book. At most 20 lines. For example:
            &ldquo;Over 18s only&rdquo;, &ldquo;Photo ID required&rdquo;.
          </p>
        </div>
      </fieldset>
    </>
  );
}

/** Price, floor and the sales window. Separate from the details above because
 *  a price change bumps the event's pricing version, and a customer quote
 *  frozen against the old one is then refused rather than repriced behind
 *  them — so it is worth an administrator seeing these grouped and labelled. */
export function PricingFields({ event, includeAllocation = false }: {
  event?: StaffEvent;
  includeAllocation?: boolean;
}) {
  const pounds = (pence: number | undefined) =>
    pence === undefined ? "" : (pence / 100).toFixed(2);
  const timezone = event?.timezone ?? "Europe/London";

  return (
    <fieldset className="ev-admin__group">
      <legend>Price and sales</legend>

      <div className="ev-field">
        <label className="ev-field__label" htmlFor="regularPence">Regular price (£)</label>
        <input className="ev-admin__input" id="regularPence" name="regularPence" type="text"
          inputMode="decimal" required placeholder="12.00"
          defaultValue={pounds(event?.regularPence)} />
      </div>

      <div className="ev-field">
        <label className="ev-field__label" htmlFor="minimumPence">Minimum selling price (£)</label>
        <input className="ev-admin__input" id="minimumPence" name="minimumPence" type="text"
          inputMode="decimal" required placeholder="10.00"
          defaultValue={pounds(event?.minimumPence)} />
        <p className="ev-note">
          The floor Accqui will sell at. Points can discount a ticket down to this
          amount and no further. It must not be above the regular price.
        </p>
      </div>

      {includeAllocation ? (
        <div className="ev-field">
          <label className="ev-field__label" htmlFor="allocation">Accqui allocation</label>
          <input className="ev-admin__input" id="allocation" name="allocation" type="text"
            inputMode="numeric" required placeholder="100" defaultValue="" />
          <p className="ev-note">
            How many tickets Accqui has for this event — not the venue&rsquo;s capacity.
            An event cannot be published with none.
          </p>
        </div>
      ) : null}

      <div className="ev-field">
        <label className="ev-field__label" htmlFor="salesOpenAt">Sales open (optional)</label>
        <input className="ev-admin__input" id="salesOpenAt" name="salesOpenAt" type="datetime-local"
          defaultValue={toZonedInput(event?.salesOpenAt, timezone)} />
      </div>

      <div className="ev-field">
        <label className="ev-field__label" htmlFor="salesCloseAt">Sales close (optional)</label>
        <input className="ev-admin__input" id="salesCloseAt" name="salesCloseAt" type="datetime-local"
          defaultValue={toZonedInput(event?.salesCloseAt, timezone)} />
        <p className="ev-note">
          Leave both empty to sell from publication until the event.
        </p>
      </div>
    </fieldset>
  );
}
