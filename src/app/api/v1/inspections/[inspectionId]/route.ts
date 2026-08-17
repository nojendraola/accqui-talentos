// GET /api/v1/inspections/{id} — one Move-In Record, with its rooms.
//
// ── WHAT THIS ROUTE IS AND IS NOT ──────────────────────────────────────────
// It is a TRANSPORT. Authority — a readable occupancy whose period OVERLAPS the
// inspection window — and the projection that decides what may appear in the
// body both live in `getInspectionDetailForUser`. Nothing is re-decided here.
//
// `withReadyActor` answers WHO is calling and that their account is set up, and
// stops there. It does not authorise the inspection; the read runs on the
// service role, which bypasses RLS, so the in-code temporal check inside the
// read model IS the boundary.
//
// ── 404 IS THE ANSWER FOR "EXISTS, BUT NOT YOURS" ──────────────────────────
// A caller with no overlapping occupancy is told the move-in is not there.
// Answering 403 would make this an existence oracle for inspection ids. That is
// the SAME rule as `GET /v1/properties/{propertyId}`, with one addition the
// property route does not need: property membership alone is not enough here —
// the caller's occupancy PERIOD must overlap the inspection window, so a later
// occupant of the same property still gets 404.
//
// ── 404 IS NOT THE ANSWER FOR "WE BROKE" ───────────────────────────────────
// `READ_FAILED` (the database refused to answer) is a retryable 500, never a
// 404 — telling someone their move-in does not exist when the truth is a failed
// query is the most alarming way this endpoint could be wrong. The read model
// separates the two so this handler can keep them apart.
//
// ── NOT RATE LIMITED, DELIBERATELY ─────────────────────────────────────────
// Like the property read, this serves a caller who already holds a verified
// token from our own tables; a limiter here would eventually refuse a renter
// refreshing their own move-in on bad signal.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import { ApiError, requireUuid } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { fail, ok } from "@/lib/api/v1/response";
import { getInspectionDetailForUser } from "@/lib/property/inspection-view";

// The authority read and the inspection read both need the service-role client.
export const runtime = "nodejs";

// Per-actor and read at request time. Never prerendered, never shared-cached.
export const dynamic = "force-dynamic";

export const GET = withReadyActor(async (userId, _request, { params }) => {
  // A client-supplied id is an untrusted LOOKUP, never an assertion. Validating
  // the shape at the edge makes a malformed id the 400 it is, instead of a
  // Postgres 22P02 surfacing as a 500 with the driver's text attached.
  const inspectionId = requireUuid(params.inspectionId, "inspection id");

  const outcome = await getInspectionDetailForUser(inspectionId, userId);
  if (!outcome.ok) {
    if (outcome.reason === "NOT_FOUND") {
      // One message for "no such move-in" and for "not yours". Two would make
      // the difference readable, which is the whole thing being withheld.
      throw ApiError.notFound("We couldn't find that move-in.");
    }
    // The read model already logged the driver's message. A failed query must
    // never be reported as "your move-in isn't there".
    return fail("INTERNAL", 500, "We couldn't load that move-in. Try again.");
  }

  // Straight through: the projection is the read model's, never an object
  // literal rebuilt here — a literal is a second copy of the disclosure rule.
  return ok(outcome.data);
});
