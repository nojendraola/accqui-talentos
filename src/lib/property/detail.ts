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
// `getPropertyAuthority` is the only predicate, and a caller without one is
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

import { supabaseAdmin } from "@/lib/supabase/admin";
import { getPropertyAuthority } from "@/lib/property/access";
import { isRoomScope, isRoomType } from "@/lib/property/rooms";
import type { PropertyRoomView } from "@/lib/property/setup";
import {
  isPropertyStatus,
  type OccupancyRole,
  type OccupancySource,
  type OccupancyStatus,
  type PropertyStatus,
} from "@/lib/property/occupancy";
import {
  isSupportedJurisdiction,
  type PropertyJurisdiction,
} from "@/lib/property/jurisdiction";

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
 * reads below run on the service role, which bypasses RLS, so the authority
 * check IS the boundary.
 */
export async function getPropertyDetail(
  userId: string,
  propertyId: string,
): Promise<PropertyDetailOutcome> {
  const authority = await getPropertyAuthority(propertyId, userId);
  // `canRead` already encodes "ACTIVE or ENDED"; the occupancy guard beside it
  // is not belt-and-braces but the contract — the payload REQUIRES an occupancy,
  // and a shape with a null there would make every client write a branch for a
  // state that means "you should not have got this far".
  if (!authority.canRead || !authority.occupancy) return { ok: false, reason: "NOT_FOUND" };

  const db = supabaseAdmin();

  // Named columns, never `*`. A `select("*")` here would put `normalized_address`
  // and `created_by` on the wire the moment nobody was looking, and would hand
  // every future column to clients by default — which is how a coordinate ends
  // up in a response somebody swore could not contain one.
  const [{ data: property, error: propertyError }, { data: roomRows, error: roomError }] =
    await Promise.all([
      db
        .from("properties")
        .select(
          "id, postcode, address_line1, address_line2, post_town, country_code, jurisdiction, status, uprn, archived_at, created_at",
        )
        .eq("id", propertyId)
        .maybeSingle(),
      db
        .from("property_rooms")
        .select("id, property_id, room_type, display_name, scope, sequence")
        .eq("property_id", propertyId)
        // ARCHIVED rooms are out of new workflows, and the contract publishes no
        // status field to tell them apart — so listing one would present a
        // retired room as walkable. This is the same set `createInspectionForUser`
        // counts and snapshots, so what a client sees here is what a Move-In
        // would actually cover.
        .eq("status", "ACTIVE")
        // Walkthrough order is server-assigned; `id` breaks ties so two rooms
        // sharing a sequence do not swap places between two identical requests.
        .order("sequence", { ascending: true })
        .order("id", { ascending: true }),
    ]);

  if (propertyError || roomError) {
    console.error(
      "[property] detail read failed:",
      propertyError?.message ?? roomError?.message,
    );
    return { ok: false, reason: "READ_FAILED" };
  }
  // An occupancy cannot outlive its property (FK, ON DELETE CASCADE), so this
  // is unreachable — and it is written anyway, because the alternative to
  // stating it is a `!` that turns a schema surprise into a 500.
  if (!property) return { ok: false, reason: "NOT_FOUND" };

  // The two enums below are CHECK-constrained in 0027, so a row that fails
  // these guards cannot exist. They are guards rather than casts because the
  // contract publishes CLOSED enums: a value outside them does not degrade a
  // generated client gracefully, it throws while parsing — and the honest
  // answer to "we cannot classify this home" is a refusal, not a guess.
  if (!isSupportedJurisdiction(property.jurisdiction) || !isPropertyStatus(property.status)) {
    console.error("[property] detail read: unclassifiable property row", property.id);
    return { ok: false, reason: "READ_FAILED" };
  }

  const occupancy = authority.occupancy;

  return {
    ok: true,
    data: {
      property: {
        id: property.id,
        postcode: property.postcode,
        addressLine1: property.address_line1,
        addressLine2: property.address_line2,
        postTown: property.post_town,
        countryCode: property.country_code,
        jurisdiction: property.jurisdiction,
        status: property.status,
        uprn: property.uprn,
        archivedAt: property.archived_at,
        createdAt: property.created_at,
      },
      occupancy: {
        id: occupancy.id,
        propertyId: occupancy.property_id,
        // Narrowed from the row's `text` columns, all three CHECK-constrained
        // in 0027. Unlike the two above these are not worth refusing a whole
        // home over — but they are still not invented: `tenancy_id` is
        // deliberately absent from this projection, because tenancy is lineage
        // and must never look like an access input on a wire contract.
        role: occupancy.occupancy_role as OccupancyRole,
        source: occupancy.occupancy_source as OccupancySource,
        status: occupancy.status as OccupancyStatus,
        startsOn: occupancy.starts_on,
        endsOn: occupancy.ends_on,
        canManage: occupancy.can_manage === true,
      },
      rooms: (roomRows ?? []).flatMap((r) => {
        // FAIL CLOSED, per room. `scope` has no default anywhere in this
        // codebase — an unclassified room is a refusal, not a guess — so a room
        // whose scope or type we cannot recognise is OMITTED rather than
        // published with a plausible value. Casting instead would let a private
        // room arrive at a client looking shared, which is the exact privacy
        // bug the no-default rule exists to prevent.
        if (!isRoomScope(r.scope) || !isRoomType(r.room_type)) {
          console.error("[property] detail read: unclassifiable room omitted", r.id);
          return [];
        }
        return [
          {
            id: r.id,
            propertyId: r.property_id,
            roomType: r.room_type,
            displayName: r.display_name,
            scope: r.scope,
            sequence: r.sequence,
          },
        ];
      }),
    },
  };
}
