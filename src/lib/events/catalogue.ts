// Where the customer-facing Events screens get their catalogue.
//
// TWO SOURCES, chosen by configuration, both development-only:
//
//   1. `EVENTS_API_BASE_URL` set  → the real Events booking service, reading
//      published events out of PostgreSQL. This is the path that will become
//      production, via a same-origin gateway to Cloud Run.
//   2. otherwise                  → the hard-coded fixtures, so the journey can
//      still be clicked through with no database running.
//
// BOTH remain behind the preview guard in preview-fixtures.ts, so neither can
// serve anything in production. The fetch path adds no Supabase dependency and
// holds no database credential: the browser never sees this module, and the
// service is reached server-to-server.
//
// WHAT THIS IS NOT: the production gateway. The real path authenticates the
// caller, forwards a verified user context, and re-checks authorization at the
// Cloud Run boundary. None of that exists yet, which is exactly why this is
// development-only and says so.

import "server-only";
import { artworkUrl } from "./administration/artwork";
import {
  isEventsSurfaceEnabled,
  previewEvent,
  previewEvents,
  type EventStatus,
  type PreviewEvent,
} from "./preview-fixtures";

/** The service's published-event shape. Only the fields the customer screens
 *  use are declared; anything else the service returns is ignored rather than
 *  silently trusted. */
interface ServiceEvent {
  id: string;
  title: string;
  description: string;
  venue: { name: string; address: string; city: string };
  startsAt: string;
  endsAt: string;
  salesOpenAt?: string | null;
  salesCloseAt?: string | null;
  timezone: string;
  entryConditions: string[];
  artworkObject?: string | null;
  regularPence: number;
  minimumPence: number;
  allocation: number;
  remaining: number;
  pricingVersion: number;
}

export function eventsApiBaseUrl(): string | null {
  if (!isEventsSurfaceEnabled()) return null;
  const raw = process.env.EVENTS_API_BASE_URL?.trim();
  // Enablement, not preview: a hosted staging runtime is a production BUILD
  // and must still reach the real service. Sample data stays behind
  // `isPreviewEnabled()`, which `previewEvents()` asserts on separately.
  if (!raw || !isEventsSurfaceEnabled()) return null;
  try {
    const url = new URL(raw);
    // http is accepted only because this path cannot run in production at all;
    // the preview guard already refuses there.
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Artwork is a deterministic gradient derived from the event id.
 *
 *  Cloud Storage artwork is a later increment: the schema carries an
 *  `artwork_object` name, but nothing uploads or serves one yet. Deriving a
 *  stable colour pair from the id keeps the listing legible without inventing
 *  an image URL that does not exist. */
function artworkFor(id: string): readonly [string, string] {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) h = (Math.imul(h, 31) + id.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  return [`hsl(${hue} 62% 42%)`, `hsl(${(hue + 38) % 360} 66% 56%)`];
}

function isServiceEvent(value: unknown): value is ServiceEvent {
  if (typeof value !== "object" || value === null) return false;
  const e = value as Record<string, unknown>;
  const venue = e.venue as Record<string, unknown> | undefined;
  return (
    typeof e.id === "string" &&
    typeof e.title === "string" &&
    typeof e.startsAt === "string" &&
    typeof e.endsAt === "string" &&
    (e.salesOpenAt == null || typeof e.salesOpenAt === "string") &&
    (e.salesCloseAt == null || typeof e.salesCloseAt === "string") &&
    Number.isSafeInteger(e.regularPence) &&
    Number.isSafeInteger(e.minimumPence) &&
    Number.isSafeInteger(e.allocation) &&
    Number.isSafeInteger(e.remaining) &&
    Number.isSafeInteger(e.pricingVersion) &&
    typeof venue?.name === "string"
  );
}

/** Map a service event onto the shape the screens already render.
 *
 *  Anything the service does not send is defaulted here rather than assumed:
 *  a published event from the API is PUBLISHED by definition (the view cannot
 *  return anything else), and "sold" is derived from allocation minus what
 *  remains, so the screens never have to know the held/committed split. */
function toPreviewEvent(e: ServiceEvent): PreviewEvent {
  const firstLine = e.description.split(/\n|\. /)[0]?.trim() ?? "";
  return {
    id: e.id,
    title: e.title,
    strapline: firstLine.length > 0 && firstLine.length <= 90
      ? firstLine.replace(/\.$/, "")
      : `${e.venue.name}, ${e.venue.city}`,
    description: e.description,
    artwork: artworkFor(e.id),
    // Official artwork, when staff have attached one. `artworkUrl` refuses any
    // name this system could not have produced, so a row carrying something
    // unexpected yields null and the card keeps its gradient.
    artworkUrl: e.artworkObject ? artworkUrl(e.artworkObject) : null,
    venueName: e.venue.name,
    venueAddress: e.venue.address,
    city: e.venue.city,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    salesOpenAt: e.salesOpenAt,
    salesCloseAt: e.salesCloseAt,
    timezone: e.timezone,
    entryConditions: e.entryConditions ?? [],
    regularPence: e.regularPence,
    minimumPence: e.minimumPence,
    allocation: e.allocation,
    allocationSold: Math.max(0, e.allocation - e.remaining),
    pricingVersion: e.pricingVersion,
    // The service only publishes through a view that filters on PUBLISHED, so
    // lifecycle is published; its sale window and remaining inventory still apply.
    status: "PUBLISHED" as EventStatus,
  };
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    // Availability changes by the second; a cached catalogue would show tickets
    // that are gone.
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Events service returned ${response.status}`);
  return response.json();
}

/**
 * The customer catalogue.
 *
 * When the service is unreachable this THROWS rather than quietly falling back
 * to fixtures. A silent fallback would show invented events under a heading
 * that says they are real, and the error boundary already tells the customer
 * plainly that nothing could be loaded.
 */
export async function listCatalogueEvents(): Promise<readonly PreviewEvent[]> {
  const base = eventsApiBaseUrl();
  if (!base) return previewEvents();

  const payload = await fetchJson(`${base}/v1/events?limit=50`);
  const items = (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) throw new Error("Events service returned an unexpected catalogue");
  if (!items.every(isServiceEvent)) throw new Error("Events service returned malformed events");
  return items.map(toPreviewEvent);
}

export async function findCatalogueEvent(id: string): Promise<PreviewEvent | undefined> {
  const base = eventsApiBaseUrl();
  if (!base) return previewEvent(id);

  const response = await fetch(`${base}/v1/events/${encodeURIComponent(id)}`, {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Events service returned ${response.status}`);
  const body: unknown = await response.json();
  if (!isServiceEvent(body)) throw new Error("Events service returned a malformed event");
  return toPreviewEvent(body);
}

/** Which source is in use, so the preview banner can say so honestly rather
 *  than leaving a reviewer to guess whether what they see came from a database. */
export function catalogueSource(): "service" | "fixtures" {
  return eventsApiBaseUrl() ? "service" : "fixtures";
}
