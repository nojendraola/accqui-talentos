// Events customer preview — DEVELOPMENT-ONLY fixtures.
//
// WHAT THIS IS: hard-coded sample data so the approved Figma customer journey can
// be clicked through before any backend exists. There is no Cloud SQL, no Rewards
// call, no Stripe, no email and no ticket signing behind any of it.
//
// WHAT THIS IS NOT: a data source. Nothing here may ever be read by a production
// code path, and nothing here is authority for a price, a balance, an allocation
// or an admission. The real figures come from Cloud SQL (inventory, orders,
// tickets) and the Rewards ledger (points), neither of which exists yet.
//
// TWO INDEPENDENT GUARDS, because one is a single edit away from being wrong:
//
//   1. `NODE_ENV === "production"` THROWS. Not "returns empty", not "logs a
//      warning" — throws, so a production build that somehow reached this module
//      fails loudly rather than serving invented events as if they were real.
//   2. `EVENTS_PREVIEW_ENABLED` must be exactly the string "true". Absent, empty,
//      "1", "TRUE" or anything else leaves the preview off, so the route 404s in
//      any environment where it was not deliberately switched on.
//
// This mirrors the guard already used by the Rewards design preview in
// src/app/app/layout.tsx (`NODE_ENV !== "production" && ACCQUI_REWARDS_DESIGN_PREVIEW
// === "true"`), rather than inventing a second, differently-shaped escape hatch.

export type EventStatus = "PUBLISHED" | "SOLD_OUT" | "SALES_CLOSED";

import type { CSSProperties } from "react";

export interface PreviewEvent {
  id: string;
  title: string;
  /** Short line under the title in listings. */
  strapline: string;
  description: string;
  /** Two CSS colours. The fallback when an event has no official artwork, and
   *  the backdrop behind one that does — so a missing or unreachable image
   *  leaves a coloured card rather than a broken-image icon. */
  artwork: readonly [string, string];
  /** Where the official artwork is served from, when staff have attached one.
   *  A same-origin path, never a URL the event row supplied: the row stores an
   *  object NAME and the read path builds the address from it. */
  artworkUrl?: string | null;
  venueName: string;
  venueAddress: string;
  city: string;
  /** ISO instant. Rendered in `timezone`, never in the viewer's local zone —
   *  a door time is a fact about the venue, not about where you are reading. */
  startsAt: string;
  endsAt: string;
  salesOpenAt?: string | null;
  salesCloseAt?: string | null;
  timezone: string;
  entryConditions: readonly string[];
  regularPence: number;
  minimumPence: number;
  /** Which version of the event's PRICE a quote was computed against.
   *
   *  Only present when the catalogue came from the booking service. A quote
   *  carrying a stale one is refused at reservation rather than repriced behind
   *  the customer; the fixtures have no versioning because nothing can change
   *  underneath them. */
  pricingVersion?: number;
  /** Accqui's own purchased allocation — NOT the venue's capacity. */
  allocation: number;
  allocationSold: number;
  status: EventStatus;
}

/** SAMPLE MODE ONLY. The invented balance shown when no booking service is
 *  configured, and labelled "sample" wherever it appears. With the service
 *  connected, screens show the authoritative Rewards figure or say it could not
 *  be read — they NEVER fall back to this number (reservations.ts
 *  `memberPointsBalance`). 2,470 matches the Rewards design preview. */
export const PREVIEW_AVAILABLE_POINTS = 2470;

export class PreviewDisabledError extends Error {
  constructor(reason: string) {
    super(`Events preview is not available: ${reason}`);
    this.name = "PreviewDisabledError";
  }
}

/** True only in a non-production runtime that explicitly opted in. This gates
 *  SAMPLE DATA and nothing else: `previewEvents()` asserts on top of it, so
 *  neither a missing check nor a missing flag can result in invented events
 *  being served. It stays production-forbidden, permanently.
 *
 *  It is deliberately NOT what decides whether the Events surfaces exist — see
 *  `isEventsSurfaceEnabled()`. Conflating the two meant a hosted deployment
 *  could not run the real thing without also unlocking fixtures. */
import { EVENTS_WEBSITE_ARCHIVED } from "./website-archive";

export function isPreviewEnabled(): boolean {
  return (
    process.env.NODE_ENV !== "production" && process.env.EVENTS_PREVIEW_ENABLED === "true"
  );
}

/** Whether the REAL Events surfaces exist in this deployment.
 *
 *  Separate from `isPreviewEnabled()` on purpose. A hosted staging runtime is
 *  `NODE_ENV=production` — it is a production BUILD, not the production SITE —
 *  and it needs the genuine customer, staff and scanner surfaces talking to the
 *  real booking service. What it must never get is sample data, development
 *  identities, or a simulated payment or Rewards adapter; each of those has its
 *  own flag and this touches none of them.
 *
 *  Compared EXACTLY, like every other flag here. Absent means off, so the
 *  production website is unchanged by this existing. */
export function isEventsSurfaceEnabled(): boolean {
  // Archived by the founder: an existing runtime true flag must not reopen it.
  return !EVENTS_WEBSITE_ARCHIVED && process.env.EVENTS_SURFACE_ENABLED === "true";
}

function assertPreviewEnabled(): void {
  if (process.env.NODE_ENV === "production") {
    throw new PreviewDisabledError("sample data must never be served in production");
  }
  if (process.env.EVENTS_PREVIEW_ENABLED !== "true") {
    throw new PreviewDisabledError("EVENTS_PREVIEW_ENABLED is not \"true\"");
  }
}

const EVENTS: readonly PreviewEvent[] = [
  {
    id: "sample-northern-quarter-live",
    title: "Northern Quarter Live",
    strapline: "Six local acts across two rooms",
    description:
      "An all-evening showcase of Leicester bands and DJs across the main room and the basement. Doors at 7pm, first act on at 7.45pm. Bar open until close.",
    artwork: ["#375dfb", "#7b3ff2"],
    venueName: "The Cookie",
    venueAddress: "68 High Street",
    city: "Leicester",
    startsAt: "2026-10-17T18:00:00Z",
    endsAt: "2026-10-17T22:30:00Z",
    timezone: "Europe/London",
    entryConditions: [
      "Over 18s only — photo ID required",
      "One QR ticket admits one person",
      "No re-entry after leaving the venue",
    ],
    regularPence: 1200,
    minimumPence: 1000,
    allocation: 120,
    allocationSold: 41,
    status: "PUBLISHED",
  },
  {
    id: "sample-sunday-roast-sessions",
    title: "Sunday Roast Sessions",
    strapline: "Long lunch, live jazz, one sitting",
    description:
      "A single seating with a three-course roast and a live trio from 2pm. Ticket covers entry and the set menu; drinks are paid at the table.",
    artwork: ["#16794a", "#4aa373"],
    venueName: "Green Room Kitchen",
    venueAddress: "12 Rutland Street",
    city: "Leicester",
    startsAt: "2026-10-25T12:30:00Z",
    endsAt: "2026-10-25T16:00:00Z",
    timezone: "Europe/London",
    entryConditions: [
      "Arrive within 20 minutes of the sitting time",
      "Dietary requirements by email at least 48 hours ahead",
      "One QR ticket admits one person",
    ],
    regularPence: 3200,
    minimumPence: 2600,
    allocation: 40,
    allocationSold: 36,
    status: "PUBLISHED",
  },
  {
    id: "sample-late-night-film-club",
    title: "Late Night Film Club",
    strapline: "Double bill, 35mm, one night only",
    description:
      "Two features back to back from a single print, introduced by the programmer. Runs past midnight; last trains are not guaranteed.",
    artwork: ["#10182b", "#375dfb"],
    venueName: "Phoenix Basement",
    venueAddress: "4 Midland Street",
    city: "Leicester",
    startsAt: "2026-11-07T21:00:00Z",
    endsAt: "2026-11-08T01:30:00Z",
    timezone: "Europe/London",
    entryConditions: [
      "Over 15s only",
      "Latecomers seated between features only",
      "One QR ticket admits one person",
    ],
    regularPence: 900,
    minimumPence: 900,
    allocation: 80,
    allocationSold: 12,
    status: "PUBLISHED",
  },
  {
    id: "sample-harvest-street-feast",
    title: "Harvest Street Feast",
    strapline: "Twelve kitchens, one courtyard",
    description:
      "An outdoor food market takeover with twelve independent kitchens. Entry ticket only; food and drink are bought from each trader.",
    artwork: ["#b4530a", "#e08b34"],
    venueName: "St Martin's Courtyard",
    venueAddress: "St Martin's Square",
    city: "Leicester",
    startsAt: "2026-10-11T11:00:00Z",
    endsAt: "2026-10-11T18:00:00Z",
    timezone: "Europe/London",
    entryConditions: ["All ages welcome", "Outdoors — the event runs in light rain"],
    regularPence: 600,
    minimumPence: 500,
    allocation: 200,
    allocationSold: 200,
    status: "SOLD_OUT",
  },
  {
    id: "sample-autumn-poetry-night",
    title: "Autumn Poetry Night",
    strapline: "Open floor, eight readers",
    description:
      "An open-floor reading with eight booked readers and a short open slot. Sales for this event have closed; the door list is final.",
    artwork: ["#5b2d8f", "#8f5bc4"],
    venueName: "Attenborough Arts",
    venueAddress: "Lancaster Road",
    city: "Leicester",
    startsAt: "2026-09-27T18:30:00Z",
    endsAt: "2026-09-27T21:00:00Z",
    timezone: "Europe/London",
    entryConditions: ["All ages welcome", "One QR ticket admits one person"],
    regularPence: 500,
    minimumPence: 400,
    allocation: 60,
    allocationSold: 47,
    status: "SALES_CLOSED",
  },
];

export function previewEvents(): readonly PreviewEvent[] {
  assertPreviewEnabled();
  return EVENTS;
}

export function previewEvent(id: string): PreviewEvent | undefined {
  return previewEvents().find((event) => event.id === id);
}

/** Tickets Accqui still holds. Allocation is Accqui's purchased block, not the
 *  venue's capacity, so this can reach zero while the venue is half empty. */
export function remaining(event: Pick<PreviewEvent, "allocation" | "allocationSold">): number {
  return Math.max(0, event.allocation - event.allocationSold);
}

export function isEventEnded(event: Pick<PreviewEvent, "endsAt">, now: Date = new Date()): boolean {
  const endsAt = Date.parse(event.endsAt);
  // Invalid service data must fail closed: an event without a usable end time
  // is never allowed to keep accepting money indefinitely.
  return !Number.isFinite(endsAt) || endsAt <= now.getTime();
}

export function isOnSaleAt(event: PreviewEvent, now: Date): boolean {
  return saleState(event, now).kind === "on_sale";
}

/** Presentation only; the service rechecks the window and inventory at reserve. */
export function saleState(event: Pick<PreviewEvent, "endsAt" | "salesOpenAt" | "salesCloseAt" | "allocation" | "allocationSold"> & { status: string }, now: Date = new Date()) {
  if (event.status === "CANCELLED") return { kind: "cancelled", label: "Cancelled", message: "This event has been cancelled." } as const;
  if (!Number.isFinite(Date.parse(event.endsAt))) return { kind: "unavailable", label: "Sales unavailable", message: "The event timing could not be confirmed." } as const;
  if (isEventEnded(event, now)) return { kind: "ended", label: "Event ended", message: "This event has finished." } as const;
  if (event.status === "SALES_CLOSED") return { kind: "closed", label: "Sales closed", message: "Ticket sales have closed." } as const;
  if (event.status !== "PUBLISHED" && event.status !== "SOLD_OUT") return { kind: "unavailable", label: "Not on sale", message: "This event is not available for new bookings." } as const;
  const opens = event.salesOpenAt != null ? Date.parse(event.salesOpenAt) : null;
  const closes = event.salesCloseAt != null ? Date.parse(event.salesCloseAt) : null;
  if ((opens !== null && !Number.isFinite(opens)) || (closes !== null && !Number.isFinite(closes))) {
    return { kind: "unavailable", label: "Sales unavailable", message: "The ticket sale window could not be confirmed." } as const;
  }
  if (opens !== null && opens > now.getTime()) return { kind: "not_open", label: "Not on sale yet", message: "Ticket sales have not opened yet." } as const;
  if (closes !== null && closes <= now.getTime()) return { kind: "closed", label: "Sales closed", message: "Ticket sales have closed." } as const;
  if (event.status === "SOLD_OUT" || remaining(event) === 0) return { kind: "sold_out", label: "Sold out", message: "Accqui’s allocation for this event has sold out." } as const;
  return { kind: "on_sale", label: "On sale", message: "Tickets are available." } as const;
}

/** The production predicate deliberately accepts one argument so it is safe to
 * pass directly to Array.filter (whose second argument is an array index, not a
 * clock). Tests that need a fixed instant use isOnSaleAt instead. */
export function isOnSale(event: PreviewEvent): boolean {
  return isOnSaleAt(event, new Date());
}

/** The most tickets a customer may choose right now: what Accqui has left.
 *
 *  There is NO per-account limit (product decision, 16 September 2026). This
 *  number is advisory — it can be stale by the time checkout is submitted — and
 *  the only authority is the booking service's conditional inventory update,
 *  which refuses anything beyond the remaining allocation as `sold_out`. */
export function purchasableQuantity(event: PreviewEvent): number {
  return remaining(event);
}

const TIME = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/London",
  timeZoneName: "short",
});

const DATE_ONLY = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "Europe/London",
});

/** Always rendered in the venue's zone with the zone shown, so a customer in
 *  another country cannot read a door time that is not the door time. */
export function formatEventTime(iso: string): string {
  return TIME.format(new Date(iso));
}

export function formatEventDate(iso: string): string {
  return DATE_ONLY.format(new Date(iso));
}

/* ── When an event happens ─────────────────────────────────────────────────
 *
 * MOST EVENTS START AND END ON THE SAME DAY. A gig from 14:00 to 20:00 is the
 * ordinary case, and it used to render as
 *
 *     Saturday 21 November
 *     Sat 21 Nov, 14:00 GMT — ends Sat 21 Nov, 20:00 GMT
 *
 * which states the date three times and reads as though something had gone
 * wrong. Nothing had. `ends_at > starts_at` is the only rule — in the database
 * (`events_time_order`) and in the validator — so a same-day event has always
 * been accepted. It merely looked as though it had not been.
 *
 * So the day is stated ONCE, and the end repeats it only when the event really
 * does run past midnight, which is the case that repetition exists for.
 *
 * The other half: the formatters above hard-code Europe/London, while the event
 * carries its own IANA zone and the staff form both reads and writes in it. A
 * Paris event at 20:00 was shown to customers as 19:00. The schema comment on
 * `events.timezone` says a door time is "a fact about the venue", so the zone is
 * data and not a rendering preference — and this uses the event's.
 */

function zoned(iso: string, timezone: string, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: timezone })
      .format(new Date(iso));
  } catch {
    // An unusable zone must not blank out a listing. The column is constrained
    // and the validator checks the zone against the platform, so this is a
    // fallback for the impossible rather than an expected path.
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "Europe/London" })
      .format(new Date(iso));
  }
}

/** Whether both instants fall on the same calendar day AT THE VENUE — not in
 *  the reader's zone. An event is same-day, or not, where it happens. */
function sameDayAtVenue(startsAt: string, endsAt: string, timezone: string): boolean {
  const day = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
  return zoned(startsAt, timezone, day) === zoned(endsAt, timezone, day);
}

export interface EventWhen {
  /** "Saturday 21 November" — the day it happens, stated once. */
  date: string;
  /** "14:00 — 20:00 GMT", or "21:00 — 02:00 GMT on Sun 22 Nov" when it runs
   *  past midnight. */
  time: string;
  /** True when it runs past midnight at the venue. */
  overnight: boolean;
}

/**
 * When an event happens, in the venue's own zone.
 *
 * `timezone` is required rather than defaulted: every caller has an event in
 * hand, and a default would silently reintroduce the London assumption this
 * exists to remove.
 */
export function formatEventWhen(
  startsAt: string, endsAt: string, timezone: string,
): EventWhen {
  const clock = { hour: "2-digit", minute: "2-digit" } as const;
  const overnight = !sameDayAtVenue(startsAt, endsAt, timezone);

  const from = zoned(startsAt, timezone, clock);
  // The zone abbreviation appears ONCE, on the end, so a reader still gets it
  // without "GMT" twice in six words.
  const to = zoned(endsAt, timezone, { ...clock, timeZoneName: "short" });

  return {
    date: zoned(startsAt, timezone, { weekday: "long", day: "numeric", month: "long" }),
    time: overnight
      ? `${from} — ${to} on ${zoned(endsAt, timezone, { weekday: "short", day: "numeric", month: "short" })}`
      : `${from} — ${to}`,
    overnight,
  };
}

export function formatPence(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}


/** The card or hero backdrop: the official artwork when there is one, always
 *  over the event's own gradient. Layered rather than swapped so an image that
 *  is missing, slow or unreachable leaves a coloured panel behind it instead of
 *  a broken-image icon. */
export function artworkStyle(event: PreviewEvent): CSSProperties {
  const gradient = `linear-gradient(135deg, ${event.artwork[0]}, ${event.artwork[1]})`;
  const launchArtwork: Readonly<Record<string, string>> = {
    "261715fd-dcdb-4808-a8b9-ef9aa9842c35": "/events/261715fd-dcdb-4808-a8b9-ef9aa9842c35/hero.png",
  };
  const artworkUrl = event.artworkUrl ?? launchArtwork[event.id];
  if (!artworkUrl) return { background: gradient };
  return {
    background: gradient,
    backgroundImage: `url("${artworkUrl}"), ${gradient}`,
    backgroundSize: "cover",
    backgroundPosition: "center",
  };
}

export function formatPoints(points: number): string {
  return points.toLocaleString("en-GB");
}
