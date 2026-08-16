// POST /api/v1/properties/{propertyId}/rooms — set the home's rooms up.
//
// ── WHAT THIS ROUTE IS AND IS NOT ──────────────────────────────────────────
// It is a TRANSPORT. Cohort membership, `canManage` at this property, the
// per-room validation that refuses an unclassified room, the insert and the
// private-room assignment all live in `addPropertyRoomsForUser`, which the web
// server action calls with the same arguments. Nothing is re-decided here.
//
// `withActor` answers WHO is calling and stops there. It does not authorise,
// and this handler must never be read as if it did — the service role bypasses
// RLS, so the in-code checks inside the service module ARE the boundary.
//
// ── THE SCHEMA BELOW IS A SHAPE CHECK, NOT THE RULE ────────────────────────
// `validateRoomDraft` remains the authority on what a room may be, and it runs
// on every draft inside the domain function regardless of what zod accepted.
// The schema exists so a client learns which FIELD it got wrong at the edge,
// with a 400, instead of receiving one refusal for a batch of sixty rooms. Two
// layers, one authority — the edge may only ever be stricter in shape, never
// more permissive in meaning.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import { z } from "zod";

import { ApiError, readJson, requireIdempotencyKey, requireUuid } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { ok } from "@/lib/api/v1/response";
import { ROOM_SCOPES, ROOM_TYPES } from "@/lib/property/rooms";
import { MAX_ROOMS_PER_CALL, addPropertyRoomsForUser } from "@/lib/property/setup";

// The cohort lookup, the authority read and the inserts need the service-role
// client and the Supabase admin SDK.
export const runtime = "nodejs";

// A write, resolved per-actor at request time. Never prerendered, never cached.
export const dynamic = "force-dynamic";

const RoomDraftBody = z.object({
  // The stored vocabulary, imported rather than restated. A client localises
  // these; it never displays them raw.
  roomType: z.enum(ROOM_TYPES),
  displayName: z.string().trim().min(1).max(80),
  // ── NO DEFAULT, HERE OR ANYWHERE ─────────────────────────────────────────
  // `scope` is an access boundary, not a label: a SHARED room can be claimed by
  // any participant and a PRIVATE one only by the assigned occupancy. Defaulting
  // an absent value to SHARED would be a privacy bug wearing the costume of a
  // convenience, so an unclassified room is refused — by this schema, and again
  // by `validateRoomDraft` behind it.
  scope: z.enum(ROOM_SCOPES),
  // Walkthrough order. Optional because the domain assigns 0 when it is absent
  // — stated because that is per ROOM, not per batch: omit it and every room
  // sequences to 0, leaving the walk order to a tiebreak the client did not
  // choose. It is not filled in from the array index here, because inventing an
  // order the caller did not send is the kind of helpfulness that later reads
  // as a bug. Bounded because it is an integer a caller picks freely.
  sequence: z.number().int().min(0).max(999).optional(),
});

const AddRoomsBody = z.object({
  // The bound is the DOMAIN's constant, imported rather than restated: a copy
  // that happens to agree today is one edit away from a batch this schema
  // accepts and the function behind it refuses.
  rooms: z.array(RoomDraftBody).min(1).max(MAX_ROOMS_PER_CALL),
  /**
   * REQUIRED, and deliberately not defaulted in either direction.
   *
   * MEASURED, on the founder's own property: rooms marked "just mine" were
   * created PRIVATE and assigned to nobody, so their own bedroom and bathroom
   * rendered as "Housemate's room" and they could not work in either. Defaulting
   * to `true` reproduces the opposite bug — a housemate's bedroom, added by the
   * person setting the place up, silently claimed for the wrong person.
   *
   * Neither guess is safe, so the client states it. A required boolean is also
   * the only version of this that can be relaxed later without breaking anyone.
   */
  assignPrivateToSelf: z.boolean(),
});

export const POST = withReadyActor(async (userId, request, { params }) => {
  // A client-supplied id is an untrusted LOOKUP, never an assertion. Validating
  // the shape at the edge makes a malformed id the 400 it is, instead of a
  // Postgres 22P02 surfacing as a 500 with the driver's text attached.
  const propertyId = requireUuid(params.propertyId, "property id");

  // Transport-level dedup metadata: a REQUIRED header, not a body field, so the
  // body stays a pure representation of "the rooms to create" and the request
  // hash is computed over that pure payload. `Headers.get` is case-insensitive.
  // Absent or malformed is a 400 with `details.reason: INVALID_IDEMPOTENCY_KEY`.
  const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));

  const body = await readJson(request);
  const parsed = AddRoomsBody.safeParse(body);
  if (!parsed.success) {
    // The path, and nothing else — "rooms.3.scope" tells a developer exactly
    // which room to look at, while zod's own issue text names internal
    // expectations that are not the caller's business.
    // `map(String)` before joining: a zod path element is a PropertyKey, and
    // joining a symbol throws — turning a 400 we meant to send into a 500.
    const field = parsed.error.issues[0]?.path.map(String).join(".") || "request body";
    throw ApiError.badRequest(`Check the "${field}" you sent and try again.`);
  }

  const outcome = await addPropertyRoomsForUser(
    userId,
    propertyId,
    parsed.data.rooms,
    { assignPrivateToSelf: parsed.data.assignPrivateToSelf, idempotencyKey },
  );
  if (!outcome.ok) throw toApiError(outcome);

  // 201: rooms now exist at new identities.
  //
  // `assigned` is reported rather than implied. The private-room assignment is
  // non-fatal when it fails — refusing the whole call would strand rooms that
  // were created fine — so a client that assumed success would show someone
  // their own bedroom labelled as a housemate's. Comparing `assigned` to the
  // PRIVATE rooms it sent is how it says something true instead.
  return ok(
    {
      created: outcome.data.rooms.length,
      assigned: outcome.data.assigned,
      rooms: outcome.data.rooms,
    },
    201,
  );
});

type Refusal = Extract<Awaited<ReturnType<typeof addPropertyRoomsForUser>>, { ok: false }>;

/**
 * Translate a domain refusal into an HTTP one.
 *
 * Exhaustive by construction, with no `default` — see the same function in
 * `src/app/api/v1/properties/route.ts` for why that matters. The message is
 * always the domain's own.
 *
 * Exported for the wire-contract unit test, which asserts the idempotency
 * refusals map to the exact codes/statuses/details a shipped client parses,
 * rather than driving the whole authenticated handler.
 */
export function toApiError(outcome: Refusal): ApiError {
  switch (outcome.reason) {
    case "NOT_IN_BETA":
      // FEATURE_DISABLED at 403: a cohort, not a permission, and no resource is
      // named. /v1/capabilities already reports `betaCohort` to an
      // authenticated caller.
      return ApiError.featureDisabled(outcome.message, 403);

    case "NO_OCCUPANCY":
      // NOT_FOUND, not FORBIDDEN. A caller with no occupancy must not be able to
      // tell "this property is not yours" from "this property does not exist" —
      // otherwise this route confirms a home for every id an attacker guesses.
      // The domain's message is deliberately the same one a manager-less
      // occupant gets, so the two refusals do not read differently either.
      return ApiError.notFound(outcome.message);

    case "NOT_PERMITTED":
      // FORBIDDEN is honest here and only here: this caller can already read the
      // property, so naming it discloses nothing new, and "you may look but not
      // configure" is exactly what 403 means.
      return ApiError.forbidden(outcome.message);

    case "NO_ROOMS":
    case "TOO_MANY_ROOMS":
    case "INVALID_ROOM":
      // The request is wrong, and its own message says how. INVALID_ROOM
      // carries `validateRoomDraft`'s wording — "Every room must be marked
      // shared or private" — which is the sentence a person needs; a status
      // code cannot say that.
      return ApiError.badRequest(outcome.message);

    case "INVALID_IDEMPOTENCY_KEY":
      // A backstop that the edge (`requireIdempotencyKey`) has already caught, so
      // this rarely fires — but when it does it is the same 400 with the same
      // machine reason, so a client branches identically wherever it surfaced.
      return ApiError.badRequest(outcome.message, { reason: "INVALID_IDEMPOTENCY_KEY" });

    case "IDEMPOTENCY_CONFLICT":
      // Same key, DIFFERENT rooms — a client bug, not a replay. CONFLICT is
      // already in the closed set; the machine specifics ride in details.reason
      // (`ApiError.conflict` takes no details, so the constructor is used).
      return new ApiError("CONFLICT", 409, outcome.message, {
        reason: "IDEMPOTENCY_CONFLICT",
      });

    case "IDEMPOTENCY_UNAVAILABLE":
      // The transient replay-unknown fail-safe. UNAVAILABLE, not INTERNAL:
      // retryable with the SAME request and the same key.
      return new ApiError("UNAVAILABLE", 503, outcome.message);

    case "CREATE_FAILED":
      // Our defect. Generic product string; the driver's text stayed in the log.
      return new ApiError("INTERNAL", 500, outcome.message);
  }
}
