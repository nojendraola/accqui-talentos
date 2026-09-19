import "server-only";

// Reading ONE home — the property, the caller's own occupancy, and the rooms.
//
// ── WHY THIS HAS NO WEB CALLER ─────────────────────────────────────────────
// The web never needed it: its pages read a property through the inspection
// view, or through the entry-state resolver, both of which answer a different
// question ("what should this screen offer?"). A native client asks the plain
// one — "tell me about this home" — and it is not served by squeezing it out of
// a screen-shaped resolver, which would tie a versioned API's payload to
// whatever the web dashboard last needed. So this is a read model in its own
// right, written once and called by the /v1 route.
//
// ── AUTHORITY IS AN OCCUPANCY ROW AND NOTHING ELSE ─────────────────────────
// The repository's actor-bound membership predicate is the only authority, and
// a caller without one is
// told the property does not exist. That is not politeness: answering 403 for
// "exists, but not yours" turns this endpoint into an existence oracle for any
// address in the country, since property ids are the only thing an attacker
// would need to enumerate. ENDED occupancies still read — the record exists to
// be produced AFTER the tenancy ends, so `status = ACTIVE` is not the read
// predicate here or anywhere.
//
// ── WHAT MAY NEVER APPEAR IN THIS PAYLOAD ──────────────────────────────────
// No coordinate, no `property_address_anchors` row, not even its quality: a
// renter never learns a distance, an accuracy or a position from us, and the
// anchor table is deny-all for a reason. No `normalized_address` (property
// identity, not an address to display), no `created_by`. And no OTHER
// occupant's anything — not their name, their email, their dates, nor which of
// them holds which private room. The caller's own occupancy is the only one
// described, because it is the only one that is theirs.

import { propertyRepositoryForActor } from "@/lib/property/repository";
import type { PropertyRoomView } from "@/lib/property/setup";
import {
  type OccupancyRole,
  type OccupancySource,
  type OccupancyStatus,
  type PropertyStatus,
} from "@/lib/property/occupancy";
import type { PropertyJurisdiction } from "@/lib/property/jurisdiction";

/**
 * The home itself.
 *
 * Nullability is copied from the generated row types, not guessed: a client
 * generated from this contract gets an optional exactly where the database has
 * one, and nowhere else.
 */
export interface PropertyView {
  id: string;
  postcode: string;
  addressLine1: string;
  addressLine2: string | null;
  postTown: string | null;
  /** ISO 3166-1 alpha-2. All four UK nations are `GB` — see `jurisdiction`. */
  countryCode: string;
  /**
   * Resolved ONCE at creation from provider metadata and persisted. Read from
   * the row and never re-derived here — an address string is not evidence of a
   * jurisdiction, and a second resolver is a second answer waiting to disagree.
   */
  jurisdiction: PropertyJurisdiction;
  /** Lifecycle metadata, NEVER an authorisation shortcut. ARCHIVED still reads. */
  status: PropertyStatus;
  /** A string, not an integer: UPRNs run to 12 digits and leading zeros count. */
  uprn: string | null;
  archivedAt: string | null;
  createdAt: string;
}

/** The CALLER'S OWN relationship to the home. Never anybody else's. */
export interface OccupancyView {
  id: string;
  propertyId: string;
  role: OccupancyRole;
  source: OccupancySource;
  status: OccupancyStatus;
  startsOn: string;
  /** The INCLUSIVE last day, or null for open-ended — null is not "unknown". */
  endsOn: string | null;
  /**
   * Advisory, for UI only. Every write re-checks it server-side, so hiding a
   * control on the strength of this is a courtesy and never the control.
   */
  canManage: boolean;
}

export interface PropertyDetail {
  property: PropertyView;
  occupancy: OccupancyView;
  /**
   * Embedded rather than paginated: a home has tens of rooms, not thousands,
   * and a second round trip on a phone with poor signal costs more than the
   * bytes.
   *
   * Every ACTIVE room, including private ones the caller does not hold. That is
   * not a disclosure decision made here — the inspection dashboard already
   * shows every room's own name beside "Housemate's room", because a
   * walkthrough that hid rooms would misrepresent the home. What is NOT here is
   * the assignment: who holds which private room is another occupant's
   * business, and this payload never names them.
   */
  rooms: PropertyRoomView[];
}

/**
 * NOT_FOUND covers both "no such property" and "not yours" — deliberately
 * indistinguishable. READ_FAILED means the database refused to answer; it is
 * separated so the route can say "we broke" rather than "it isn't there",
 * because telling somebody their home does not exist when the truth is a failed
 * query is the single most alarming way this endpoint could be wrong.
 */
export type PropertyDetailOutcome =
  | { ok: true; data: PropertyDetail }
  | { ok: false; reason: "NOT_FOUND" | "READ_FAILED" };

/**
 * Read one home on behalf of an ALREADY-VERIFIED user.
 *
 * `userId` is an assertion by the caller that it verified this identity — a
 * bearer token for /v1. Nothing here re-checks it, and nothing here can. The
 * The selected repository binds that verified actor before it reads. Supabase
 * still uses the service role behind an explicit authority predicate; Cloud
 * SQL additionally installs the actor in a bounded transaction and applies
 * forced row policies.
 */
export async function getPropertyDetail(
  userId: string,
  propertyId: string,
): Promise<PropertyDetailOutcome> {
  let detail;
  try {
    detail = await propertyRepositoryForActor(userId).getDetail(propertyId);
  } catch {
    // Repository/provider errors are operational facts, not renter-visible
    // table names, identifiers or driver messages.
    console.error("[property] detail read failed");
    return { ok: false, reason: "READ_FAILED" };
  }
  if (!detail) return { ok: false, reason: "NOT_FOUND" };

  return {
    ok: true,
    data: {
      property: detail.property,
      occupancy: {
        id: detail.membership.id,
        propertyId: detail.membership.propertyId,
        // Narrowed from the row's `text` columns, all three CHECK-constrained
        // in 0027. Unlike the two above these are not worth refusing a whole
        // home over — but they are still not invented: `tenancy_id` is
        // deliberately absent from this projection, because tenancy is lineage
        // and must never look like an access input on a wire contract.
        role: detail.membership.role as OccupancyRole,
        source: detail.membership.source as OccupancySource,
        status: detail.membership.status as OccupancyStatus,
        startsOn: detail.membership.startsOn,
        endsOn: detail.membership.endsOn,
        canManage: detail.membership.canManage,
      },
      rooms: detail.rooms,
    },
  };
}
