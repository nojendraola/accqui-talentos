// GET /api/v1/properties/{propertyId} — one home, with its rooms.
//
// ── WHAT THIS ROUTE IS AND IS NOT ──────────────────────────────────────────
// It is a TRANSPORT. Authority — an occupancy row, and nothing else — and the
// projection that decides what may appear in the body both live in
// `getPropertyDetail`. Nothing is re-decided here.
//
// `withActor` answers WHO is calling and stops there. It does not authorise,
// and this handler must never be read as if it did — the read runs on the
// service role, which bypasses RLS, so the in-code check inside the read model
// IS the boundary.
//
// ── 404 IS THE ANSWER FOR "EXISTS, BUT NOT YOURS" ──────────────────────────
// A caller with no occupancy is told the property is not there. Answering 403
// would make this endpoint an existence oracle: property ids are the only thing
// an attacker would need to enumerate, and "forbidden" confirms a home for
// every id that hits. FORBIDDEN stays reserved for a caller who can already
// read a property and lacks authority for the specific thing they asked.
//
// A PAST occupant still reads. `status = ACTIVE` is not the read predicate
// anywhere in this system — a Move-In record exists to be produced after the
// tenancy ends, so locking out the person who made it would defeat the product.
//
// ── NOT RATE LIMITED, DELIBERATELY ─────────────────────────────────────────
// The creation route is throttled because it spends money upstream. This one
// reads two of our own tables for a caller who already holds a verified token,
// and a limiter here would eventually refuse a renter refreshing their own home
// in a hallway with bad signal. Nothing about it is cheaper to abuse than to
// serve.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import { ApiError, requireUuid } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { fail, ok } from "@/lib/api/v1/response";
import { getPropertyDetail } from "@/lib/property/detail";

// The authority read and the property read both need the service-role client.
export const runtime = "nodejs";

// Per-actor and read at request time. Never prerendered, never shared-cached.
export const dynamic = "force-dynamic";

export const GET = withReadyActor(async (userId, _request, { params }) => {
  // A client-supplied id is an untrusted LOOKUP, never an assertion. Validating
  // the shape at the edge makes a malformed id the 400 it is, instead of a
  // Postgres 22P02 surfacing as a 500 with the driver's text attached.
  const propertyId = requireUuid(params.propertyId, "property id");

  const outcome = await getPropertyDetail(userId, propertyId);
  if (!outcome.ok) {
    if (outcome.reason === "NOT_FOUND") {
      // One message for "no such home" and for "not yours". Two would make the
      // difference readable, which is the whole thing being withheld.
      throw ApiError.notFound("We couldn't find that home.");
    }
    // The read model already logged the driver's message. A failed query must
    // never be reported as "your home isn't there" — that is the most alarming
    // way this endpoint could be wrong, and it is a different sentence from
    // "something went wrong at our end".
    return fail("INTERNAL", 500, "We couldn't load that home. Try again.");
  }

  // Straight through: the projection is the read model's, never an object
  // literal rebuilt here. A literal is a second copy of the disclosure rule —
  // no coordinate, no anchor, no other occupant — and it drifts the first time
  // somebody adds a field to the read model without looking at this file.
  return ok(outcome.data);
});
