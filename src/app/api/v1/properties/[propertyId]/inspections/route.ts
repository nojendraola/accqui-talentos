// POST /api/v1/properties/{propertyId}/inspections — start a Move-In record.
//
// ── WHAT THIS ROUTE IS AND IS NOT ──────────────────────────────────────────
// It is a TRANSPORT. Every rule that decides whether this may happen — cohort
// membership, `canManage` at this property, ACTIVE lifecycle, ENGLAND
// jurisdiction, at least one ACTIVE room, the server-computed window, the
// one-live-Move-In slot — lives in `createInspectionForUser`, which the web
// server action calls with the same arguments. Nothing is re-decided here, and
// nothing may be: a check written twice is a check that gets weakened once.
//
// `withActor` answers WHO is calling and stops there. It does not authorise, and
// this handler must never be read as if it did — the service role bypasses RLS,
// so the in-code checks inside the service module ARE the boundary.
//
// ── THE INSPECTION IS PROPERTY-SCOPED, AND THE URL SAYS SO ─────────────────
// The collaboration boundary is `property_id`; a room-by-room HMO is three
// tenancies, one property, one inspection. There is no tenancy segment in this
// path and there must not be — a URL is a contract, and one that named a
// tenancy would invite a client to treat tenancy as the access input.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import { z } from "zod";

import { ApiError, requireUuid } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { ok } from "@/lib/api/v1/response";
import {
  createInspectionForUser,
  type CreateInspectionRefusal,
} from "@/lib/property/inspection-service";

// The cohort lookup, the authority read and the creation RPC all need the
// service-role client and the Supabase admin SDK.
export const runtime = "nodejs";

// A write, resolved per-actor at request time. Never prerendered, never cached.
export const dynamic = "force-dynamic";

/**
 * The body carries nothing, and that is the contract.
 *
 * ── WHY THIS IS NOT `.strict()` ────────────────────────────────────────────
 * Rejecting unknown keys looks like the stricter choice and buys nothing here.
 * `createInspectionForUser(propertyId, userId)` has no parameter through which
 * a window, an occupancy, a type or a status could arrive, so an extra key is
 * UNREADABLE rather than merely ignored — the invariant is structural, not
 * validated. Meanwhile a strict schema turns any envelope field a future client
 * build sends (a build number, a request id) into a 400 on the one CTA the Home
 * dashboard has. Refusing a request we could have honoured, to re-state a
 * guarantee the function signature already makes, is the worse trade. Zod's
 * default is exactly right: unknown keys are STRIPPED, and what survives is
 * `{}` — which is all this route was ever going to read.
 *
 * It still refuses a body that is not an object at all (a bare string, an
 * array, `null`), because that is a client that has misunderstood the route
 * rather than one that sent more than it needed.
 */
const CreateInspectionBody = z.object({});

/**
 * An ABSENT body is normal here and must not be a refusal.
 *
 * The shared `readJson` treats an empty body as BAD_REQUEST, which is right for
 * a route with required fields and wrong for one with none: a client POSTing
 * with no body is not making a mistake. Malformed JSON still is.
 */
async function readBodylessJson(request: Request): Promise<unknown> {
  const raw = (await request.text()).trim();
  if (raw === "") return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw ApiError.badRequest("Send a JSON body, or send none at all.");
  }
}

export const POST = withReadyActor(async (userId, request, { params }) => {
  // A client-supplied id is an untrusted LOOKUP, never an assertion. Validating
  // the shape at the edge makes a malformed id the 400 it is, instead of a
  // Postgres 22P02 surfacing as a 500 with the driver's text attached.
  const propertyId = requireUuid(params.propertyId, "property id");

  const body = await readBodylessJson(request);
  const parsed = CreateInspectionBody.safeParse(body);
  if (!parsed.success) {
    // The issue list names paths and expected types; it is useful in a log and
    // is not the caller's business for a body that should be empty.
    throw ApiError.badRequest("That request body isn't valid.");
  }

  const outcome = await createInspectionForUser(propertyId, userId);
  if (!outcome.ok) throw toApiError(outcome);

  // 201: a record now exists at a new identity. `roomCount` is a count of the
  // snapshot the RPC took, never the rooms themselves — no names, no scopes, no
  // occupant labels, none of which this response needs.
  return ok(
    { inspectionId: outcome.data.inspectionId, roomCount: outcome.data.roomCount },
    201,
  );
});

type Refusal = { reason: CreateInspectionRefusal; message: string };

/**
 * Translate a domain refusal into an HTTP one.
 *
 * ── EXHAUSTIVE BY CONSTRUCTION, WITH NO `default` ──────────────────────────
 * A `default` branch is where a refusal added later lands silently, and it
 * would land as whatever that branch happens to be — most likely a 500,
 * reporting a perfectly good refusal as our defect. There is none: the switch
 * covers the closed `CreateInspectionRefusal` union and the declared return
 * type excludes `undefined`, so adding a refusal to the service module fails to
 * compile here until someone decides what it means over HTTP.
 *
 * The MESSAGE is always the service's own. Writing renter-facing words a second
 * time here is how the app and the website end up explaining the same refusal
 * differently to the same person; and the one string that must never appear —
 * the Postgres driver's message — is already confined to a `console.error` in
 * the service module.
 */
function toApiError(outcome: Refusal): ApiError {
  switch (outcome.reason) {
    case "NOT_IN_BETA":
    case "UNSUPPORTED_JURISDICTION":
      // FEATURE_DISABLED, never FORBIDDEN, and 403 rather than 503: the
      // pipeline is up and nothing about this caller's permissions is at issue
      // — Phase 1 is England only and the beta is a cohort. A client told
      // FORBIDDEN would prompt for a different sign-in, which fixes neither.
      // /v1/capabilities already reports `betaCohort` to an authenticated
      // caller, so this discloses nothing they cannot already ask for.
      return ApiError.featureDisabled(outcome.message, 403);

    case "NO_AUTHORITY":
      return ApiError.forbidden(outcome.message);

    case "PROPERTY_NOT_FOUND":
      return ApiError.notFound(outcome.message);

    case "PROPERTY_ARCHIVED":
    case "NO_ROOMS":
    case "ALREADY_LIVE":
      // All three are "the request is well-formed, the world is not ready for
      // it", which is what 409 means and what neither 400 nor 403 does.
      //
      // PROPERTY_ARCHIVED is 409 and NOT 403 deliberately. Property status is
      // lifecycle metadata and never an authorization shortcut (AGENTS.md);
      // answering 403 would teach every client that archived means "not
      // yours", which is the opposite of the truth — an archived property
      // stays readable and merely takes no new work.
      //
      // NO_ROOMS is 409 and not 400 for the same reason: nothing is wrong with
      // what was sent. An inspection created over zero rooms would take the
      // one-live-Move-In slot and never be completable, so refusing is the
      // only honest answer — and the fix is on the property, not the request.
      return ApiError.conflict(outcome.message);

    case "WINDOW_INVALID":
    case "CREATE_FAILED":
      // The window is computed by the server from a 14-day default, so a
      // window this server rejects is this server's defect, not the caller's —
      // 500, with the generic message, exactly like an unexpected RPC failure.
      return new ApiError("INTERNAL", 500, outcome.message);
  }
}
