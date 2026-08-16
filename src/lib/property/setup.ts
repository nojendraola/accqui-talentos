import "server-only";

// Setting a home up — creating the property, and configuring its rooms — for a
// caller this module never resolves itself.
//
// ── WHY THIS IS NOT IN property-actions.ts ─────────────────────────────────
// Both actions resolved their caller from the cookie session on their first
// line, which meant every check that followed — cohort membership, the
// jurisdiction refusal, `canManage`, the duplicate resolver that only ever
// looks at homes the caller already occupies — was reachable only by something
// holding a cookie. The native API has no cookie and must never look at one:
// `src/lib/auth/actor.ts` explains at length that native clients share an
// origin with the web app, so a cookie would authenticate exactly the requests
// we have to refuse. Two callers needing the same checks from two different
// identity sources is the situation in which a second copy of those checks
// appears, and the copy is always the weaker one.
//
// So identity is a PARAMETER here and nothing in this file can discover it. The
// web action resolves the cookie user and calls in; the /v1 route resolves the
// bearer actor and calls in. The authority checks are written once.
//
// ── WHAT IS DELIBERATELY NOT HERE ──────────────────────────────────────────
// No rate limiting. Property creation makes a PAID provider call, so it is
// rationed — but at the /v1 route, not here, because putting the limiter in
// this function would silently impose a new ceiling on the web flow that has
// never had one. A throttle that appears under an existing surface as a side
// effect of an extraction is a behaviour change nobody asked for.
//
// No `revalidatePath`, no `redirect`, no cookie access. Those belong to a
// framework this module must not assume it is running inside.

import { createHash } from "node:crypto";

import { logAudit } from "@/lib/audit";
import { IDEMPOTENCY_KEY_RE } from "@/lib/api/v1/route";
import type { Json } from "@/lib/supabase/types";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getAddressProvider } from "@/lib/address/ideal-postcodes";
import { normalisePostcode } from "@/lib/address/types";
import type { ResolvedAddress } from "@/lib/address/types";
import { isBetaCohortMember } from "@/lib/property/beta-cohort";
import { getPropertyAuthority } from "@/lib/property/access";
import type { PropertyRoomInsert } from "@/lib/property/access";
import {
  jurisdictionMessage,
  resolveJurisdiction,
} from "@/lib/property/jurisdiction";
import {
  validateRoomDraft,
  type RoomDraft,
  type RoomScope,
  type RoomType,
} from "@/lib/property/rooms";
import { daysBetween, isIsoDate, type IsoDate } from "@/lib/property/occupancy";
import { todayInLondon } from "@/lib/property/invitations";

/**
 * The property-first Move-In product is in founder beta.
 *
 * ── WHY THE COHORT GATES SETUP AND NOT JUST AI ─────────────────────────────
 * Capture is a GLOBAL flag — `isCaptureEnabled()` consults no cohort — so the
 * moment it is switched on for the founder it is on for everyone who can reach
 * a property. Property creation itself was gated on nothing but a session, so
 * any of the ~268 production accounts could invoke it. The cohort is what makes
 * "controlled beta" mean something on this surface.
 *
 * Refused with the SAME message as an ordinary permission failure. A stranger
 * probing these actions learns that they cannot do this, not that a beta exists
 * and they are outside it.
 *
 * Reuses `beta_testers` — the one cohort in this codebase. A second cohort
 * system would be a second thing to forget to update.
 */
export async function betaCohortAllows(userId: string): Promise<boolean> {
  return isBetaCohortMember(userId);
}

export const NOT_IN_BETA_MESSAGE =
  "Accqui Move-In isn't available on your account yet.";

/** How far ahead a self-declared move-in date may sit. Typo guard. */
const SELF_START_FUTURE_MAX_DAYS = 365;
/**
 * How far back a creator may date their OWN occupancy.
 *
 * ── THERE IS NO DATABASE BACKSTOP ──────────────────────────────────────────
 * The `current_date - v_backdate_max_days` trigger in 0027 guards
 * `property_invitations.proposed_starts_on` — the INVITE path, where one person
 * proposes a date for another. `property_occupancies.starts_on` has no such
 * check for a self-created occupancy, so this constant is the only bound.
 *
 * A year covers the overwhelming majority of "document the place I currently
 * live in" cases. It stays a bound rather than becoming unlimited because this
 * is a self-declared date with nothing checking it, and a move-in record dated
 * years back is making a claim about a condition nobody can still evidence.
 * It is a plausibility guard, not a security boundary — the invite bound, which
 * IS one, lives in `invitations.ts` and is untouched by this.
 */
const SELF_START_BACKDATE_MAX_DAYS = 365;

/**
 * Validate a client-supplied calendar date for the caller's OWN occupancy.
 *
 * Returns null when the input is unusable, so the caller can say so in words
 * rather than letting a constraint violation surface as "please try again".
 * An empty value means "today" — a renter who does not answer the question is
 * recording the move-in they are standing in the middle of.
 */
function validateSelfStartsOn(raw: unknown): IsoDate | null {
  const value = String(raw ?? "").trim();
  if (value === "") return todayInLondon();
  if (!isIsoDate(value)) return null;
  const today = todayInLondon();
  if (daysBetween(value, today) > SELF_START_BACKDATE_MAX_DAYS) return null;
  if (daysBetween(today, value) > SELF_START_FUTURE_MAX_DAYS) return null;
  return value;
}

// ── Property creation ───────────────────────────────────────────────────────

export interface CreatePropertyInput {
  postcode: string;
  /** Opaque provider address id, from the postcode lookup. */
  addressId: string;
  /** The creator's own move-in date. */
  startsOn: string;
}

export interface CreatePropertyData {
  propertyId: string;
  occupancyId: string;
  /** True when we hold a usable coordinate; proximity capture needs one later. */
  hasAnchor: boolean;
  /**
   * We resolved to a home this caller already occupies instead of creating a
   * second copy of it. The UI says so rather than pretending it made something.
   *
   * OPTIONAL here and REQUIRED on the wire. Every path in this file sets it, so
   * the optionality is only a type-level leftover — but a generated client
   * cannot tell "absent" from "false" without writing the branch this contract
   * exists to delete, so the /v1 route coerces `?? false` rather than passing
   * the shape straight through.
   */
  resolvedExisting?: boolean;
}

/**
 * Every way creating a property can be refused, as a closed set.
 *
 * Closed because the /v1 route switches on it to choose an HTTP status, and a
 * free-form string there means a refusal added later lands silently in whatever
 * the `default` branch happens to be — most likely a 500, reporting a perfectly
 * good refusal as our defect. There is no `default`; adding a member here
 * breaks the route until someone decides what it means over HTTP.
 *
 * These are CAUSES, not statuses. "The address provider has no API key" and
 * "the provider answered badly" are one 503 to a careless mapper and two
 * entirely different operational facts.
 */
export type CreatePropertyRefusal =
  | "NOT_IN_BETA"
  | "NO_ADDRESS_CHOSEN"
  | "PROVIDER_UNCONFIGURED"
  | "PROVIDER_ERROR"
  | "ADDRESS_NOT_FOUND"
  | "UNSUPPORTED_JURISDICTION"
  | "JURISDICTION_UNRESOLVED"
  | "INVALID_START_DATE"
  | "CREATE_FAILED";

export type CreatePropertyOutcome =
  | { ok: true; data: CreatePropertyData }
  | {
      ok: false;
      reason: CreatePropertyRefusal;
      /**
       * Renter-facing, and safe to display: no table names, no driver text, no
       * environment variable names. Both callers show THIS string, so the web
       * and the native app cannot drift into telling the same person two
       * different stories about the same refusal.
       */
      message: string;
      /**
       * The machine code the SERVER ACTION has always published for this
       * refusal, carried through verbatim so the extraction changes nothing the
       * web already depends on — including the refusals that deliberately
       * publish none. `reason` is the /v1 contract; this is the web one. They
       * are separate on purpose: collapsing them would make either surface's
       * next change an edit to the other's published vocabulary.
       */
      code?: string;
    };

function refuseCreate(
  reason: CreatePropertyRefusal,
  message: string,
  code?: string,
): CreatePropertyOutcome {
  return { ok: false, reason, message, code };
}

/**
 * Create a property, its address anchor, and the creator's own occupancy, on
 * behalf of an ALREADY-VERIFIED user.
 *
 * `userId` is an assertion by the caller that it verified this identity — a
 * cookie session for the web action, a bearer token for /v1. Nothing here
 * re-checks it, and nothing here can: this function is the AUTHORISATION half
 * and identity is somebody else's job.
 *
 * Every read and write below runs on the service role, which bypasses RLS, so
 * the cohort check IS the boundary rather than a friendly pre-flight.
 *
 * TRUSTED COORDINATES: the caller sends a postcode and an opaque address id.
 * The server re-resolves the full address from the provider and takes latitude,
 * longitude and country from THAT response. A coordinate that arrived from a
 * client is never written.
 *
 * Jurisdiction is resolved ONCE here from provider metadata and persisted. It is
 * never re-derived downstream. An address we cannot place in England is refused
 * rather than created with a guessed jurisdiction.
 */
export async function createPropertyForUser(
  userId: string,
  input: CreatePropertyInput,
): Promise<CreatePropertyOutcome> {
  if (!(await betaCohortAllows(userId))) {
    return refuseCreate("NOT_IN_BETA", NOT_IN_BETA_MESSAGE, "NOT_IN_BETA");
  }

  const postcode = normalisePostcode(String(input?.postcode ?? ""));
  const addressId = String(input?.addressId ?? "").trim();
  if (!postcode || !addressId) {
    return refuseCreate("NO_ADDRESS_CHOSEN", "Please choose an address.");
  }

  // Re-resolve server-side. The client's selection is an id, never a coordinate.
  const provider = getAddressProvider();
  if (!provider.isConfigured()) {
    return refuseCreate(
      "PROVIDER_UNCONFIGURED",
      "Address lookup isn't available right now.",
      "PROVIDER_UNCONFIGURED",
    );
  }

  const outcome = await provider.lookupByPostcode(postcode);
  if (outcome.kind === "not_configured") {
    return refuseCreate(
      "PROVIDER_UNCONFIGURED",
      "Address lookup isn't available right now.",
      "PROVIDER_UNCONFIGURED",
    );
  }
  if (outcome.kind === "provider_error") {
    return refuseCreate(
      "PROVIDER_ERROR",
      "We couldn't check that address just now. Please try again.",
      "PROVIDER_ERROR",
    );
  }
  if (outcome.kind === "not_found") {
    return refuseCreate(
      "ADDRESS_NOT_FOUND",
      "We couldn't find that address.",
      "ADDRESS_NOT_FOUND",
    );
  }

  const address: ResolvedAddress | undefined = outcome.addresses.find(
    (a) => a.providerAddressId === addressId,
  );
  if (!address) {
    return refuseCreate(
      "ADDRESS_NOT_FOUND",
      "We couldn't find that address.",
      "ADDRESS_NOT_FOUND",
    );
  }

  // ── England only, decided once ──
  const jurisdiction = resolveJurisdiction(address);
  if (jurisdiction.kind !== "SUPPORTED_ENGLAND") {
    // The outcome kind IS the refusal reason for both of the failing cases, so
    // there is no mapping table to fall out of step with the resolver.
    return refuseCreate(
      jurisdiction.kind,
      jurisdictionMessage(jurisdiction),
      jurisdiction.kind,
    );
  }

  const startsOn = validateSelfStartsOn(input?.startsOn);
  if (startsOn === null) {
    return refuseCreate(
      "INVALID_START_DATE",
      "That move-in date isn't valid.",
      "INVALID_START_DATE",
    );
  }

  const db = supabaseAdmin();

  // ── §6 DUPLICATE RESOLUTION, THE SMALLEST SAFE VERSION ────────────────────
  // 0027 deliberately left `normalized_address` non-unique, and its comment
  // says why: a hard constraint would turn a tolerable duplicate row into a
  // dead end for a second housemate — and, worse, would leak the existence of
  // a property to a stranger who guessed its address.
  //
  // So the resolver only ever looks at properties this caller ALREADY occupies.
  // Adding the home you already added resolves to the one you have, instead of
  // silently creating a second copy of your own house. A property somebody ELSE
  // occupies is not consulted, not mentioned, and not refused against — this
  // path stays exactly as blind to it as it was, which is the only answer that
  // does not turn address entry into an occupancy oracle.
  //
  // Matching prefers UPRN, which is assigned per addressable location, so Flat 1
  // and Flat 2 are correctly distinct. It falls back to the normalized address
  // only when the provider gave no UPRN.
  const { data: mine } = await db
    .from("property_occupancies")
    .select("property_id, properties!inner(id, uprn, normalized_address, status)")
    .eq("user_id", userId)
    .eq("status", "ACTIVE");

  const sameHome = (mine ?? []).find((row) => {
    const p = row.properties as unknown as {
      id: string; uprn: string | null; normalized_address: string; status: string;
    } | null;
    if (!p || p.status !== "ACTIVE") return false;
    return address.uprn
      ? p.uprn === address.uprn
      : p.normalized_address === address.normalizedAddress;
  });

  if (sameHome) {
    const existing = sameHome.properties as unknown as { id: string };
    const { data: anchor } = await db
      .from("property_address_anchors")
      .select("coordinate_quality")
      .eq("property_id", existing.id)
      .maybeSingle();
    const { data: occ } = await db
      .from("property_occupancies")
      .select("id")
      .eq("property_id", existing.id)
      .eq("user_id", userId)
      .eq("status", "ACTIVE")
      .order("starts_on", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (occ) {
      // Only the QUALITY of the anchor is read, never the coordinate — this
      // function returns a boolean about whether capture will be possible, and
      // a latitude has no route to a response from here.
      return {
        ok: true,
        data: {
          propertyId: existing.id,
          occupancyId: occ.id,
          hasAnchor: !!anchor && anchor.coordinate_quality !== "NONE",
          resolvedExisting: true,
        },
      };
    }
  }

  const { data: property, error: propertyError } = await db
    .from("properties")
    .insert({
      normalized_address: address.normalizedAddress,
      address_line1: address.line1,
      address_line2: address.line2,
      post_town: address.postTown,
      postcode: address.postcode,
      country_code: address.countryCode,
      jurisdiction: jurisdiction.jurisdiction,
      uprn: address.uprn,
      created_by: userId,
    })
    .select("id")
    .single();

  if (propertyError || !property) {
    // The driver's message goes to the log and NOWHERE else: it carries table
    // names and constraint names, and this function's message is displayed.
    console.error("[property] create failed:", propertyError?.message);
    return refuseCreate(
      "CREATE_FAILED",
      "We couldn't set up that property. Please try again.",
    );
  }

  // Anchor row always exists, even with no coordinate: "we looked and found
  // nothing" is a fact worth recording, and quality 'none' is what later blocks
  // proximity capture instead of a fabricated position.
  const { error: anchorError } = await db.from("property_address_anchors").insert({
    property_id: property.id,
    provider: address.provider,
    provider_address_id: address.providerAddressId,
    uprn: address.uprn,
    latitude: address.latitude,
    longitude: address.longitude,
    coordinate_quality: address.coordinateQuality,
    coordinate_source: address.coordinateSource,
    resolved_at: new Date().toISOString(),
  });
  if (anchorError) {
    // Non-fatal: the property is real and usable for setup. Proximity capture
    // simply cannot be offered until an anchor exists.
    console.error("[property] anchor insert failed (non-fatal):", anchorError.message);
  }
  // Report what actually landed, not what the provider offered. A swallowed
  // insert failure must not be reported to the caller as a usable anchor.
  const hasAnchor = !anchorError && address.coordinateQuality !== "NONE";

  // The creator's own occupancy, with setup authority.
  const { data: occupancy, error: occupancyError } = await db
    .from("property_occupancies")
    .insert({
      property_id: property.id,
      user_id: userId,
      occupancy_role: "TENANT",
      status: "ACTIVE",
      can_manage: true,
      starts_on: startsOn,
      // SERVER-DETERMINED. Not read from input — no caller can forge it.
      occupancy_source: "SELF_CREATED",
      created_by: userId,
    })
    .select("id")
    .single();

  if (occupancyError || !occupancy) {
    console.error("[property] occupancy insert failed:", occupancyError?.message);
    // Roll back the property so a creator without an occupancy can't strand a
    // row nobody can read (RLS keys reads on occupancy).
    await db.from("properties").delete().eq("id", property.id);
    return refuseCreate(
      "CREATE_FAILED",
      "We couldn't set up that property. Please try again.",
    );
  }

  await logAudit({
    action: "property.created",
    actorId: userId,
    entityType: "property",
    entityId: property.id,
    metadata: {
      jurisdiction: jurisdiction.jurisdiction,
      // Quality only — never the coordinate itself.
      coordinate_quality: address.coordinateQuality,
      has_uprn: address.uprn !== null,
    },
  });

  return {
    ok: true,
    data: {
      propertyId: property.id,
      occupancyId: occupancy.id,
      hasAnchor,
      resolvedExisting: false,
    },
  };
}

// ── Rooms ───────────────────────────────────────────────────────────────────

/**
 * A room, as every /v1 surface reports one.
 *
 * ── DECLARED ONCE, HERE, AND IMPORTED BY THE READ MODEL ────────────────────
 * `detail.ts` publishes the same shape for the room LIST, and two independent
 * declarations of one wire shape drift the first time a field is added to the
 * surface whose author happened to need it. This is the module that writes
 * rooms, so it is where the shape is stated; the read model imports the type
 * (type-only, so nothing in this file is pulled into a read path).
 *
 * The two MAPPERS are deliberately not shared: this one restates what was just
 * written through `validateRoomDraft`, while the read model must validate what
 * it found and fail closed on anything it cannot classify.
 *
 * Rooms are returned rather than counted because a native client that has just
 * created them otherwise needs a second round trip — on a phone, in an empty
 * flat, on someone else's wifi — to learn the ids of what it just made.
 */
export interface PropertyRoomView {
  id: string;
  propertyId: string;
  roomType: RoomType;
  displayName: string;
  scope: RoomScope;
  sequence: number;
}

export interface AddPropertyRoomsData {
  rooms: PropertyRoomView[];
  /**
   * How many PRIVATE rooms were actually claimed for the caller. Reported
   * rather than assumed: the assignment is non-fatal when it fails, and a
   * caller that cannot tell the difference will show someone their own bedroom
   * labelled as a housemate's.
   */
  assigned: number;
}

/**
 * Every way adding rooms can be refused, as a closed set. See
 * {@link CreatePropertyRefusal} for why it is closed.
 *
 * NO_OCCUPANCY and NOT_PERMITTED are split even though the web action shows one
 * message for both, because over HTTP they are different answers: a caller with
 * no occupancy must be told the property does not exist (a 403 there is an
 * existence oracle for any address in the country), while one who can already
 * read it and merely lacks `canManage` is told exactly that. Splitting a CAUSE
 * that was always two causes is not a weakening — both still refuse, with the
 * same words, on the same predicate.
 */
export type AddRoomsRefusal =
  | "NOT_IN_BETA"
  | "NO_OCCUPANCY"
  | "NOT_PERMITTED"
  | "NO_ROOMS"
  | "TOO_MANY_ROOMS"
  | "INVALID_ROOM"
  // ── Idempotency, added with migration 0039 ─────────────────────────────────
  // INVALID_IDEMPOTENCY_KEY is a backstop: the /v1 route rejects a bad key at
  // the edge before this function is reached, so it only ever fires for a caller
  // that bypassed the edge (it never does — the web action mints a valid one).
  // IDEMPOTENCY_CONFLICT is "same key, different rooms" and IDEMPOTENCY_UNAVAILABLE
  // is the transient replay-unknown fail-safe; both are mapped by the route to
  // wire codes (CONFLICT/UNAVAILABLE) that already exist in the closed set.
  | "INVALID_IDEMPOTENCY_KEY"
  | "IDEMPOTENCY_CONFLICT"
  | "IDEMPOTENCY_UNAVAILABLE"
  | "CREATE_FAILED";

export type AddPropertyRoomsOutcome =
  | { ok: true; data: AddPropertyRoomsData }
  | { ok: false; reason: AddRoomsRefusal; message: string; code?: string };

function refuseRooms(
  reason: AddRoomsRefusal,
  message: string,
  code?: string,
): AddPropertyRoomsOutcome {
  return { ok: false, reason, message, code };
}

/**
 * Rooms accepted in one call. A home has tens of rooms, never sixty.
 *
 * Exported so the /v1 route's schema bounds the array with THIS number rather
 * than a copy of it: two constants that merely happen to agree today are one
 * edit away from a request that passes the edge and is refused by the domain.
 */
export const MAX_ROOMS_PER_CALL = 60;

/**
 * The endpoint label written into `api_idempotency_records.endpoint`.
 *
 * Part of the ledger key alongside (property, user, idempotency_key), so the one
 * table can serve several property write endpoints without a key from one
 * colliding with a key from another. A stable string, never derived from the
 * live request path.
 */
const ROOMS_IDEMPOTENCY_ENDPOINT = "POST /v1/properties/:propertyId/rooms";

/**
 * The canonical payload fingerprint an idempotent retry is matched against.
 *
 * ── PURE, AND EXPORTED, ON PURPOSE ─────────────────────────────────────────
 * This is the whole idempotency contract in one function, so it is unit-tested
 * directly rather than through the database: the SAME rooms hash the SAME, a
 * changed scope/name/type/sequence or a reordered array hashes DIFFERENTLY (and
 * so becomes a 409, never a wrong replay), and a mere re-serialisation of an
 * identical payload does NOT change the hash.
 *
 * The digest is over a CANONICAL projection — the property id, the assignment
 * flag, and each room reduced to the ordered tuple that actually reaches the
 * database (`[room_type, display_name, scope, sequence]`). It is deliberately
 * ORDER-SENSITIVE on the rooms array: a retry that reorders the same set is a
 * different request, refused rather than silently replayed with the wrong order.
 * Only the digest is ever stored; the body itself never is.
 */
export function canonicalRoomsHash(
  propertyId: string,
  assignPrivateToSelf: boolean,
  rows: ReadonlyArray<Pick<
    PropertyRoomInsert,
    "room_type" | "display_name" | "scope" | "sequence"
  >>,
): string {
  const canonical = JSON.stringify({
    p: propertyId,
    a: assignPrivateToSelf,
    r: rows.map((r) => [r.room_type, r.display_name, r.scope, r.sequence ?? 0]),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * The discriminated jsonb `add_property_rooms_idempotent()` returns. CREATED and
 * REPLAYED both carry the same `data` shape; KEY_CONFLICT and RETRY carry none.
 * Cast from the RPC's `Json` return, because the generated types only know the
 * function returns `Json` (see the pending-0039 note in `types.ts`).
 */
type AddPropertyRoomsRpcResult =
  | { outcome: "CREATED" | "REPLAYED"; data: AddPropertyRoomsData }
  | { outcome: "KEY_CONFLICT" | "RETRY" };

/**
 * Add rooms, and — for the setup flow — claim the PRIVATE ones for the caller,
 * on behalf of an ALREADY-VERIFIED user.
 *
 * ── WHY THE ASSIGNMENT HAPPENS HERE ────────────────────────────────────────
 * MEASURED, on the founder's own property: marking a room "just mine" created
 * the room with scope PRIVATE and nothing else. `isYours` in `getInspectionView`
 * resolves from a `room_occupancy_assignments` row overlapping the inspection
 * window, and there was none — so the founder's own bathroom and bedroom
 * rendered as "Housemate's room" and they could not work in either.
 *
 * Doing it in two client-driven calls is what produced that state: rooms
 * created, assignments not, with no way for the caller to know. One server call
 * either does both or reports which rooms it could not claim.
 *
 * `assignPrivateToSelf` is EXPLICIT rather than implied by scope. Adding a
 * housemate's bedroom is the same insert with a different owner, and a default
 * that silently claimed every private room for whoever typed it is exactly the
 * kind of privacy guess this codebase refuses everywhere else.
 *
 * ── IDEMPOTENT SINCE 0039 ──────────────────────────────────────────────────
 * `idempotencyKey` is REQUIRED (both callers supply one — the /v1 route from the
 * client header, the web action from a per-submission `crypto.randomUUID()`).
 * Authority is decided FIRST — cohort, then `canManage`, then per-draft
 * validation — so no idempotency lookup can be probed by a caller who may not
 * touch this property. Only then is the batch handed to
 * `add_property_rooms_idempotent()`, which writes the room inserts, the optional
 * assignment, and the idempotency record in ONE transaction and returns the
 * ORIGINAL result on a replay. A retry with the same key and identical rooms
 * replays byte-for-byte; the same key with different rooms is a 409 conflict.
 */
export async function addPropertyRoomsForUser(
  userId: string,
  propertyId: string,
  drafts: RoomDraft[],
  options: { assignPrivateToSelf?: boolean; idempotencyKey: string },
): Promise<AddPropertyRoomsOutcome> {
  if (!(await betaCohortAllows(userId))) {
    return refuseRooms("NOT_IN_BETA", NOT_IN_BETA_MESSAGE, "NOT_IN_BETA");
  }

  // ONE authority read, two refusals. `canManagePropertyAs()` is exactly
  // `getPropertyAuthority(...).canManage`, so reading the authority directly
  // asks the same question and keeps the answer to "can this person see this
  // property at all?", which the collapsed helper throws away.
  const authority = await getPropertyAuthority(propertyId, userId);
  const denied = "You don't have permission to configure this property.";
  if (!authority.canRead) return refuseRooms("NO_OCCUPANCY", denied);
  if (!authority.canManage) return refuseRooms("NOT_PERMITTED", denied);

  if (!Array.isArray(drafts) || drafts.length === 0) {
    return refuseRooms("NO_ROOMS", "Add at least one room.");
  }
  if (drafts.length > MAX_ROOMS_PER_CALL) {
    return refuseRooms("TOO_MANY_ROOMS", "That's more rooms than we can add at once.");
  }

  const rows: PropertyRoomInsert[] = [];
  for (const draft of drafts) {
    const validated = validateRoomDraft(draft);
    // No default scope anywhere: an unclassified room is a refusal, not a guess.
    if (!validated.ok) return refuseRooms("INVALID_ROOM", validated.reason);
    rows.push({
      property_id: propertyId,
      room_type: validated.room.roomType,
      display_name: validated.room.displayName,
      scope: validated.room.scope,
      sequence: validated.room.sequence,
    });
  }

  // ── IDEMPOTENCY, AFTER AUTHORITY ─────────────────────────────────────────
  // A backstop only: the /v1 route already refused a malformed key at the edge,
  // and the web action mints a valid `crypto.randomUUID()`. The same shared
  // pattern the edge uses is applied here so the two can never disagree.
  const assignPrivateToSelf = options.assignPrivateToSelf ?? false;
  const idempotencyKey = options.idempotencyKey;
  if (!IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
    return refuseRooms(
      "INVALID_IDEMPOTENCY_KEY",
      "Send an Idempotency-Key header (8–128 characters of A–Z, a–z, 0–9, _ or -).",
    );
  }
  const requestHash = canonicalRoomsHash(propertyId, assignPrivateToSelf, rows);

  // ONE transaction: the room inserts, the optional private-room assignment, and
  // the idempotency record all commit together, or the retry replays the ORIGINAL
  // result. supabase-js cannot span statements, so the work is a SECURITY DEFINER
  // function (the 0029 create_property_inspection pattern). The private-room
  // assignment stays NON-FATAL inside the function (its own subtransaction), so a
  // failed claim rolls back only itself and `assigned` still reports the truth.
  const db = supabaseAdmin();
  const { data: rpcData, error } = await db.rpc("add_property_rooms_idempotent", {
    p_property_id: propertyId,
    p_user_id: userId,
    p_endpoint: ROOMS_IDEMPOTENCY_ENDPOINT,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_rooms: rows as unknown as Json,
    p_assign_private_to_self: assignPrivateToSelf,
  });
  if (error) {
    // The driver's message goes to the log and NOWHERE else.
    console.error("[property] add_property_rooms_idempotent failed:", error.message);
    return refuseRooms("CREATE_FAILED", "We couldn't add those rooms. Please try again.");
  }

  const result = rpcData as unknown as AddPropertyRoomsRpcResult;
  switch (result.outcome) {
    case "CREATED":
    case "REPLAYED":
      // Byte-identical on replay: `data` is the frozen `response_json` on the
      // second call and the just-built payload on the first. The route re-wraps
      // it without remapping, so create and replay put the same bytes on the wire.
      return { ok: true, data: result.data };
    case "KEY_CONFLICT":
      return refuseRooms(
        "IDEMPOTENCY_CONFLICT",
        "This request was already sent with different room details. Start a fresh request.",
      );
    case "RETRY":
      return refuseRooms(
        "IDEMPOTENCY_UNAVAILABLE",
        "We couldn't confirm that just now. Please try again.",
      );
    default:
      // An outcome the function should never return. Treated as our defect, not
      // a silent success — the closed switch above is the intended set.
      console.error("[property] add_property_rooms_idempotent unknown outcome");
      return refuseRooms("CREATE_FAILED", "We couldn't add those rooms. Please try again.");
  }
}
