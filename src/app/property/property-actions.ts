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
//
// ── WHERE THE SETUP RULES LIVE NOW ─────────────────────────────────────────
// `createProperty` and `addPropertyRooms` are two-line actions over
// `src/lib/property/setup.ts`, which takes the caller's id as a PARAMETER. The
// native /v1 routes call the same functions with a verified bearer actor —
// they must never reach `supabaseServer()`, because a cookie would authenticate
// exactly the cross-origin requests we have to refuse (`src/lib/auth/actor.ts`).
// What remains in each action here is identity plus the projection back to
// `ActionResult`; the decisions are all in the module.

import { supabaseServer } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { isIsoDate } from "@/lib/property/occupancy";
import type { RoomDraft } from "@/lib/property/rooms";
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
} from "@/lib/property/access";
import { supabaseAdmin } from "@/lib/supabase/admin";
// The property/room setup rules, and the cohort gate, now live in one module
// that resolves no identity of its own — see the header of `setup.ts` for why.
// These actions supply the cookie user; the /v1 routes supply the bearer actor.
import {
  addPropertyRoomsForUser,
  betaCohortAllows,
  createPropertyForUser,
  NOT_IN_BETA_MESSAGE,
} from "@/lib/property/setup";
import type {
  CreatePropertyData,
  CreatePropertyInput,
} from "@/lib/property/setup";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

// ── Property creation ───────────────────────────────────────────────────────

/**
 * Create a property, its address anchor, and the creator's own occupancy.
 *
 * ── WHAT IS LEFT HERE, AND WHY IT IS ONLY THIS ─────────────────────────────
 * Identity, and the projection back to `ActionResult`. Everything that DECIDES
 * anything — the cohort gate, the server-side address re-resolution, the
 * England-only jurisdiction refusal, the duplicate resolver, the writes and the
 * audit — is `createPropertyForUser`, which the /v1 route calls with a bearer
 * actor instead of a cookie user. One implementation, two callers: a check
 * written twice is a check that gets weakened once.
 *
 * The refusal's `message` and `code` are carried through verbatim, so this
 * action's contract with the web is exactly what it was before the extraction.
 */
export async function createProperty(
  input: CreatePropertyInput,
): Promise<ActionResult<CreatePropertyData>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  const outcome = await createPropertyForUser(userId, input);
  if (!outcome.ok) return fail(outcome.message, outcome.code);
  return { ok: true, data: outcome.data };
}

// ── Rooms ───────────────────────────────────────────────────────────────────

/**
 * Add rooms, and — for the setup flow — claim the PRIVATE ones for the caller.
 *
 * The rules, including why the assignment must happen in the same call, live
 * with the implementation in `addPropertyRoomsForUser`. This action supplies
 * the cookie user and reports the COUNT of what was created, which is the shape
 * the setup flow has always read.
 */
export async function addPropertyRooms(
  propertyId: string,
  drafts: RoomDraft[],
  options?: { assignPrivateToSelf?: boolean },
): Promise<ActionResult<{ created: number; assigned: number }>> {
  const userId = await currentUserId();
  if (!userId) return fail("Please sign in first.");

  // One fresh key PER submission. The domain is idempotent since 0039 and both
  // callers must supply a key; each distinct web submission is a distinct action
  // (no replay across submissions), so a per-call `crypto.randomUUID()` keeps the
  // web behaviour exactly as it was while satisfying the required parameter.
  const outcome = await addPropertyRoomsForUser(userId, propertyId, drafts, {
    ...options,
    idempotencyKey: crypto.randomUUID(),
  });
  if (!outcome.ok) return fail(outcome.message, outcome.code);
  return {
    ok: true,
    data: { created: outcome.data.rooms.length, assigned: outcome.data.assigned },
  };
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
  if (!(await betaCohortAllows(userId))) return fail(NOT_IN_BETA_MESSAGE, "NOT_IN_BETA");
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
