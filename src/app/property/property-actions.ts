"use server";

// Property foundation server actions — Prompt 1 scope only.
//
// Creates the property identity + collaboration spine: property, address anchor,
// occupancy, rooms, tenancy, invitations. NOTHING about inspections, capture,
// media, findings or reports exists yet.
//
// SECURITY SHAPE (repo convention): every write runs on the service role, which
// bypasses RLS, and is therefore preceded by an explicit in-code authority
// check. Client-supplied ids are untrusted lookups, never trusted assertions.
//
// TRUSTED COORDINATES: the browser sends a postcode and an opaque address id.
// The server re-resolves the full address from the provider and takes latitude,
// longitude and country from THAT response. A coordinate that arrived from a
// browser is never written.

import { supabaseServer } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { getAddressProvider } from "@/lib/address/ideal-postcodes";
import { normalisePostcode } from "@/lib/address/types";
import type { ResolvedAddress } from "@/lib/address/types";
import {
  jurisdictionMessage,
  resolveJurisdiction,
} from "@/lib/property/jurisdiction";
import { validateRoomDraft, type RoomDraft } from "@/lib/property/rooms";
import { daysBetween, isIsoDate, type IsoDate } from "@/lib/property/occupancy";
import {
  defaultInviteStartsOn,
  hashPropertyInviteToken,
  mintPropertyInviteToken,
  resolveInviteStartsOn,
  todayInLondon,
  INVITE_TTL_DAYS,
} from "@/lib/property/invitations";
import {
  getPropertyAuthority,
  canManagePropertyAs,
} from "@/lib/property/access";
import type {
  PropertyOccupancyRow,
  PropertyRoomRow,
  PropertyRoomInsert,
} from "@/lib/property/access";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isBetaCohortMember } from "@/lib/property/beta-cohort";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** How far ahead a self-declared move-in date may sit. Typo guard. */
const SELF_START_FUTURE_MAX_DAYS = 365;
/**
 * How far back a creator may date their OWN occupancy.
 *
 * ── CORRECTED: THERE IS NO DATABASE BACKSTOP ───────────────────────────────
 * This used to say 0027 capped it at 180 days regardless. It does not. The
 * `current_date - v_backdate_max_days` trigger guards
 * `property_invitations.proposed_starts_on` — the INVITE path, where one person
 * proposes a date for another. `property_occupancies.starts_on` has no such
 * check for a self-created occupancy, so this constant was the only bound, and
 * it was refusing something ordinary: "I moved in last September" is ten months
 * ago and was rejected as invalid.
 *
 * A year covers the overwhelming majority of "document the place I currently
 * live in" cases. It stays a bound rather than becoming unlimited because this
 * is a self-declared date with nothing checking it, and a move-in record dated
 * years back is making a claim about a condition nobody can still evidence.
 * It is a plausibility guard, not a security boundary — the invite bound, which
 * IS one, is untouched.
 */
const SELF_START_BACKDATE_MAX_DAYS = 365;

/**
 * Validate a client-supplied calendar date for the caller's OWN occupancy.
 *
 * The database guards this too, but a constraint violation surfaces as a generic
 * failure; validating here means a malformed or absurd date gets a real message
 * instead of "please try again". Returns null when the input is unusable.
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

export type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? { data?: undefined } : { data: T }))
  | { ok: false; message: string; code?: string };

function fail(message: string, code?: string): ActionResult<never> {
  return { ok: false, message, code };
}

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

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
async function betaCohortAllows(userId: string): Promise<boolean> {
  return isBetaCohortMember(userId);
}

const NOT_IN_BETA = "Accqui Move-In isn't available on your account yet.";

// ── Property creation ───────────────────────────────────────────────────────

export interface CreatePropertyInput {
  postcode: string;
  /** Opaque provider address id, from GET /api/address. */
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
   */
  resolvedExisting?: boolean;
}

/**
 * Create a property, its address anchor, and the creator's own occupancy.
 *
 * Jurisdiction is resolved ONCE here from provider metadata and persisted. It is
 * never re-derived downstream. An address we cannot place in England is refused
 * rather than created with a guessed jurisdiction.
 */
export async function createProperty(
  input: CreatePropertyInput,
): Promise<ActionResult<CreatePropertyData>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");
  if (!(await betaCohortAllows(userId))) return fail(NOT_IN_BETA, "NOT_IN_BETA");

  const postcode = normalisePostcode(String(input?.postcode ?? ""));
  const addressId = String(input?.addressId ?? "").trim();
  if (!postcode || !addressId) return fail("Please choose an address.");

  // Re-resolve server-side. The browser's selection is an id, never a coordinate.
  const provider = getAddressProvider();
  if (!provider.isConfigured()) {
    return fail("Address lookup isn't available right now.", "PROVIDER_UNCONFIGURED");
  }

  const outcome = await provider.lookupByPostcode(postcode);
  if (outcome.kind === "not_configured") {
    return fail("Address lookup isn't available right now.", "PROVIDER_UNCONFIGURED");
  }
  if (outcome.kind === "provider_error") {
    return fail("We couldn't check that address just now. Please try again.", "PROVIDER_ERROR");
  }
  if (outcome.kind === "not_found") {
    return fail("We couldn't find that address.", "ADDRESS_NOT_FOUND");
  }

  const address: ResolvedAddress | undefined = outcome.addresses.find(
    (a) => a.providerAddressId === addressId,
  );
  if (!address) return fail("We couldn't find that address.", "ADDRESS_NOT_FOUND");

  // ── England only, decided once ──
  const jurisdiction = resolveJurisdiction(address);
  if (jurisdiction.kind !== "SUPPORTED_ENGLAND") {
    return fail(jurisdictionMessage(jurisdiction), jurisdiction.kind);
  }

  const startsOn = validateSelfStartsOn(input?.startsOn);
  if (startsOn === null) {
    return fail("That move-in date isn't valid.", "INVALID_START_DATE");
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
    console.error("[property] create failed:", propertyError?.message);
    return fail("We couldn't set up that property. Please try again.");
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
      // SERVER-DETERMINED. Not read from input — the browser cannot forge it.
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
    return fail("We couldn't set up that property. Please try again.");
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
 * Add rooms, and — for the setup flow — claim the PRIVATE ones for the caller.
 *
 * ── WHY THE ASSIGNMENT HAPPENS HERE ────────────────────────────────────────
 * MEASURED, on the founder's own property: marking a room "just mine" created
 * the room with scope PRIVATE and nothing else. `isYours` in `getInspectionView`
 * resolves from a `room_occupancy_assignments` row overlapping the inspection
 * window, and there was none — so the founder's own bathroom and bedroom
 * rendered as "Housemate's room" and they could not work in either.
 *
 * Doing it in two client-driven calls is what produced that state: rooms
 * created, assignments not, with no way for the UI to know. One server call
 * either does both or reports which rooms it could not claim.
 *
 * `assignPrivateToSelf` is EXPLICIT rather than implied by scope. Adding a
 * housemate's bedroom is the same insert with a different owner, and a default
 * that silently claimed every private room for whoever typed it is exactly the
 * kind of privacy guess this codebase refuses everywhere else.
 */
export async function addPropertyRooms(
  propertyId: string,
  drafts: RoomDraft[],
  options?: { assignPrivateToSelf?: boolean },
): Promise<ActionResult<{ created: number; assigned: number }>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");
  if (!(await betaCohortAllows(userId))) return fail(NOT_IN_BETA, "NOT_IN_BETA");
  if (!(await canManagePropertyAs(propertyId, userId))) {
    return fail("You don't have permission to configure this property.");
  }
  if (!Array.isArray(drafts) || drafts.length === 0) {
    return fail("Add at least one room.");
  }
  if (drafts.length > 60) return fail("That's more rooms than we can add at once.");

  const rows: PropertyRoomInsert[] = [];
  for (const draft of drafts) {
    const validated = validateRoomDraft(draft);
    // No default scope anywhere: an unclassified room is a refusal, not a guess.
    if (!validated.ok) return fail(validated.reason);
    rows.push({
      property_id: propertyId,
      room_type: validated.room.roomType,
      display_name: validated.room.displayName,
      scope: validated.room.scope,
      sequence: validated.room.sequence,
    });
  }

  const db = supabaseAdmin();
  const { data, error } = await db
    .from("property_rooms").insert(rows).select("id, scope");
  if (error) {
    console.error("[property] room insert failed:", error.message);
    return fail("We couldn't add those rooms. Please try again.");
  }

  const created = data ?? [];
  let assigned = 0;

  if (options?.assignPrivateToSelf) {
    // The caller's own ACTIVE occupancy — resolved server-side from the
    // session, never accepted as a parameter. A browser that could name the
    // occupancy could assign somebody else's bedroom to itself.
    const { data: occupancy } = await db
      .from("property_occupancies")
      .select("id, starts_on")
      .eq("property_id", propertyId)
      .eq("user_id", userId)
      .eq("status", "ACTIVE")
      .order("starts_on", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (occupancy) {
      const privateRooms = created.filter((r) => r.scope === "PRIVATE");
      if (privateRooms.length > 0) {
        const { data: links, error: assignError } = await db
          .from("room_occupancy_assignments")
          .insert(privateRooms.map((r) => ({
            property_id: propertyId,
            room_id: r.id,
            property_occupancy_id: occupancy.id,
            starts_on: occupancy.starts_on,
          })))
          .select("id");
        if (assignError) {
          // Non-fatal: the rooms exist and the record is usable. Reporting a
          // total failure here would strand rooms that were created fine — but
          // `assigned` tells the caller the truth rather than implying success.
          console.error("[property] private room assignment failed:", assignError.message);
        }
        assigned = links?.length ?? 0;
      }
    }
  }

  return { ok: true, data: { created: created.length, assigned } };
}

/**
 * Assign a PRIVATE room to an occupancy for a period.
 *
 * Cross-property assignment is impossible by construction: the composite foreign
 * keys in 0027 require the room and the occupancy to agree with property_id.
 * The checks here exist to return a useful message before Postgres would.
 */
export async function assignPrivateRoom(
  propertyId: string,
  roomId: string,
  occupancyId: string,
  startsOn?: string,
): Promise<ActionResult<{ assignmentId: string }>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");
  if (!(await betaCohortAllows(userId))) return fail(NOT_IN_BETA, "NOT_IN_BETA");
  if (!(await canManagePropertyAs(propertyId, userId))) {
    return fail("You don't have permission to configure this property.");
  }

  const db = supabaseAdmin();

  const { data: room } = await db
    .from("property_rooms")
    .select("id, property_id, scope")
    .eq("id", roomId)
    .maybeSingle();
  const roomRow = room as Pick<PropertyRoomRow, "id" | "property_id" | "scope"> | null;
  if (!roomRow || roomRow.property_id !== propertyId) {
    return fail("We couldn't find that room.");
  }
  if (roomRow.scope !== "PRIVATE") {
    return fail("Only a private room can be assigned to one person.");
  }

  const { data: occupancy } = await db
    .from("property_occupancies")
    .select("id, property_id, starts_on")
    .eq("id", occupancyId)
    .maybeSingle();
  const occRow = occupancy as Pick<
    PropertyOccupancyRow,
    "id" | "property_id" | "starts_on"
  > | null;
  if (!occRow || occRow.property_id !== propertyId) {
    return fail("We couldn't find that occupant.");
  }

  // An assignment cannot begin before the occupancy it belongs to, and a
  // malformed date must be a message rather than a constraint violation.
  const requested = String(startsOn ?? "").trim();
  if (requested !== "" && !isIsoDate(requested)) {
    return fail("That start date isn't valid.", "INVALID_START_DATE");
  }
  if (requested !== "" && requested < occRow.starts_on) {
    return fail("A room can't be assigned before that person moved in.");
  }

  const { data: created, error } = await db
    .from("room_occupancy_assignments")
    .insert({
      property_id: propertyId,
      room_id: roomId,
      property_occupancy_id: occupancyId,
      starts_on: requested || occRow.starts_on,
    })
    .select("id")
    .single();

  if (error || !created) {
    console.error("[property] assignment failed:", error?.message);
    return fail("We couldn't assign that room. Please try again.");
  }

  return { ok: true, data: { assignmentId: created.id } };
}

// ── Tenancy ─────────────────────────────────────────────────────────────────

export async function createTenancy(
  propertyId: string,
  input: { startsOn?: string; endsOn?: string; tenancyType?: string; reference?: string },
): Promise<ActionResult<{ tenancyId: string }>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");
  if (!(await canManagePropertyAs(propertyId, userId))) {
    return fail("You don't have permission to configure this property.");
  }

  const db = supabaseAdmin();
  const { data, error } = await db
    .from("tenancies")
    .insert({
      property_id: propertyId,
      starts_on: input?.startsOn?.trim() || null,
      ends_on: input?.endsOn?.trim() || null,
      tenancy_type: input?.tenancyType?.trim() || null,
      reference: input?.reference?.trim()?.slice(0, 80) || null,
      status: "ACTIVE",
      created_by: userId,
    })
    .select("id")
    .single();

  if (error || !data) {
    console.error("[property] tenancy insert failed:", error?.message);
    return fail("We couldn't record that tenancy. Please try again.");
  }
  return { ok: true, data: { tenancyId: data.id } };
}

// ── Invitations ─────────────────────────────────────────────────────────────

export interface InviteOccupantInput {
  propertyId: string;
  email: string;
  /** Optional. Bounded by the backdate rule; defaults to today. */
  startsOn?: string;
  occupancyRole?: "TENANT" | "PERMITTED_OCCUPANT";
  tenancyId?: string | null;
}

/**
 * Invite a housemate. Returns the plaintext token ONCE for the caller to embed
 * in the invite link; only its hash is stored.
 */
export async function inviteOccupant(
  input: InviteOccupantInput,
): Promise<ActionResult<{ invitationId: string; token: string }>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const propertyId = String(input?.propertyId ?? "");
  const authority = await getPropertyAuthority(propertyId, userId);
  if (!authority.canManage || !authority.occupancy) {
    return fail("You don't have permission to invite people to this property.");
  }

  const email = String(input?.email ?? "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return fail("That email address doesn't look right.");
  }

  // THE BACKDATE RULE. The inviter may propose a date; it is bounded by their
  // own occupancy start and by a 30-day backdate limit. The invitee never
  // supplies one. Mirrored by property_invitation_guard() in 0027.
  const ctx = {
    inviterStartsOn: authority.occupancy.starts_on,
    today: todayInLondon(),
  };
  const proposed = input?.startsOn?.trim() || defaultInviteStartsOn(ctx);
  const decision = resolveInviteStartsOn(proposed, ctx);
  if (!decision.ok) return fail(decision.reason, decision.code);

  let token: string;
  let tokenHash: string;
  try {
    ({ token, tokenHash } = mintPropertyInviteToken());
  } catch (err) {
    // OTP_PEPPER absent — fail closed rather than mint an unsalted hash.
    console.error("[property] invite token mint failed:", err);
    return fail("Invitations aren't available right now.", "PEPPER_UNSET");
  }

  const db = supabaseAdmin();
  const { data, error } = await db
    .from("property_invitations")
    .insert({
      property_id: propertyId,
      invited_by_occupancy_id: authority.occupancy.id,
      invited_email: email,
      token_hash: tokenHash,
      occupancy_role: input?.occupancyRole ?? "TENANT",
      tenancy_id: input?.tenancyId ?? null,
      proposed_starts_on: decision.startsOn,
      expires_at: new Date(
        Date.now() + INVITE_TTL_DAYS * 86_400_000,
      ).toISOString(),
    })
    .select("id")
    .single();

  if (error || !data) {
    // A 23505 here means a live invite already exists for this email.
    console.error("[property] invitation insert failed:", error?.message);
    return fail("We couldn't send that invitation. Please try again.");
  }

  await logAudit({
    action: "property.occupant_invited",
    actorId: userId,
    entityType: "property",
    entityId: propertyId,
    metadata: { invitation_id: data.id, starts_on: decision.startsOn },
  });

  return { ok: true, data: { invitationId: data.id, token } };
}

/**
 * Accept an invitation: validate the token, then create the occupancy using the
 * ALREADY-VALIDATED proposed_starts_on. The accepting user cannot influence the
 * start date, which is what makes backdating unreachable from this path.
 */
export async function acceptPropertyInvitation(
  tokenPlaintext: string,
): Promise<ActionResult<{ propertyId: string; occupancyId: string }>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in to accept this invitation.");

  if (!tokenPlaintext || tokenPlaintext.length < 32) {
    return fail("We don't recognise this invitation link.");
  }

  let tokenHash: string;
  try {
    tokenHash = hashPropertyInviteToken(tokenPlaintext);
  } catch {
    return fail("Invitations aren't available right now.", "PEPPER_UNSET");
  }

  const db = supabaseAdmin();
  const { data: invite, error: lookupError } = await db
    .from("property_invitations")
    .select("*")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (lookupError) {
    console.error("[property] invite lookup failed:", lookupError.message);
    return fail("Something went wrong at our end. Please try again.");
  }
  if (!invite) return fail("We don't recognise this invitation link.");

  if (invite.status === "ACCEPTED") {
    if (invite.accepted_by === userId && invite.accepted_occupancy_id) {
      return {
        ok: true,
        data: {
          propertyId: invite.property_id,
          occupancyId: invite.accepted_occupancy_id,
        },
      };
    }
    return fail("This invitation has already been used.");
  }
  if (invite.status !== "PENDING") {
    return fail("This invitation is no longer active.");
  }
  if (Date.parse(invite.expires_at) < Date.now()) {
    return fail("This invitation link has expired.");
  }

  // Claim the invitation first. The conditional update means exactly one request
  // wins, so a double-click cannot create two occupancies.
  const { data: claimed, error: claimError } = await db
    .from("property_invitations")
    .update({
      status: "ACCEPTED",
      accepted_at: new Date().toISOString(),
      accepted_by: userId,
    })
    .eq("id", invite.id)
    .eq("status", "PENDING")
    .select("id");

  if (claimError || !claimed || claimed.length === 0) {
    return fail("This invitation has already been used.");
  }

  const { data: occupancy, error: occupancyError } = await db
    .from("property_occupancies")
    .insert({
      property_id: invite.property_id,
      user_id: userId,
      tenancy_id: invite.tenancy_id,
      occupancy_role: invite.occupancy_role,
      status: "ACTIVE",
      can_manage: false,
      // Server-validated at invite time. NOT client input.
      starts_on: invite.proposed_starts_on,
      // SERVER-DETERMINED. Not read from input — the browser cannot forge it.
      occupancy_source: "INVITATION",
      created_by: invite.accepted_by ?? userId,
    })
    .select("id")
    .single();

  if (occupancyError || !occupancy) {
    console.error("[property] occupancy from invite failed:", occupancyError?.message);
    // Release the claim so the invite stays usable.
    await db
      .from("property_invitations")
      .update({ status: "PENDING", accepted_at: null, accepted_by: null })
      .eq("id", invite.id);
    return fail("We couldn't add you to that property. Please try again.");
  }

  await db
    .from("property_invitations")
    .update({ accepted_occupancy_id: occupancy.id })
    .eq("id", invite.id);

  await logAudit({
    action: "property.invitation_accepted",
    actorId: userId,
    entityType: "property",
    entityId: invite.property_id,
    metadata: { invitation_id: invite.id, starts_on: invite.proposed_starts_on },
  });

  return {
    ok: true,
    data: { propertyId: invite.property_id, occupancyId: occupancy.id },
  };
}
