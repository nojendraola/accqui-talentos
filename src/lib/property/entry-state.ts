// The Move-In entry state: the type, the resolver that decides it, and the one
// formatter the hub needs.
//
// ── ONE RESOLVER, SO NO SURFACE CAN GUESS ──────────────────────────────────
// The entry point has exactly five states and they are decided here, from the
// database, not assembled by a page (or a phone) from three separate reads that
// could disagree:
//
//   SIGNED_OUT    — no identity at all
//   NOT_IN_BETA   — the property-first product is in founder beta
//   NO_PROPERTY   — nothing set up yet; offer "Add your home"
//   NO_INSPECTION — a home exists; offer "Start your Move-In Record"
//   IN_PROGRESS   — a live Move-In exists; offer "Continue"
//
// ── WHY THE RESOLVER LIVES HERE, NOT IN THE ACTION ─────────────────────────
// Two callers now need this answer: the web hub, whose identity comes from a
// cookie, and `GET /v1/entry-state`, whose identity comes from a bearer token.
// The route must NOT call the server action to get it — the action resolves the
// cookie user, and a native client shares an origin with the web app, so a
// cookie would answer for a request that arrived with no token or somebody
// else's (`src/lib/auth/actor.ts` explains that at length). So the body is a
// plain function taking an EXPLICIT `userId`: one implementation, two callers,
// and identity resolution stays where it belongs — in each caller's edge.
//
// ── WHAT THE RESOLVER DELIBERATELY DOES NOT DO ─────────────────────────────
// It never reports a property the caller has no ACTIVE occupancy at. The read
// is keyed on the occupancy, not the property, so there is no shape of this
// query that can describe somebody else's home — which is the same rule the
// duplicate resolver in `createProperty` follows, and it is why neither caller
// needs a separate authority check bolted on top: the predicate IS the check.
//
// The type still lives in this module rather than beside the action because
// everything exported from a "use server" file is a callable action reference,
// and a TYPE re-exported from one compiles to a runtime identifier that does
// not exist — a 500 on any page importing it. Learned the hard way on the AI
// actions file.
//
// ── THIS MODULE WAS PURE AND IS NO LONGER ──────────────────────────────────
// It now reaches the service role, so `server-only` states that in a way the
// bundler enforces. `formatWindowEnd` is still just a formatter and would look
// perfectly reasonable to import from a Client Component; without this line
// that import would quietly drag a service-role client into a browser bundle.
// With it, the same import fails the BUILD.
import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { isBetaCohortMember } from "@/lib/property/beta-cohort";
import { LIVE_MOVE_IN_STATUSES } from "@/lib/property/inspection";

// A discriminated union rather than a bag of optional fields, so no surface can
// render "Continue" without an inspection id: the state that has the button is
// the only state that carries it.
export type MoveInEntryState =
  | { kind: "SIGNED_OUT" }
  /** The property-first product is in founder beta and this is not that person. */
  | { kind: "NOT_IN_BETA" }
  /** No home set up yet. */
  | { kind: "NO_PROPERTY" }
  /** A home exists, no live Move-In yet. */
  | {
      kind: "NO_INSPECTION";
      propertyId: string;
      propertyLabel: string;
      roomCount: number;
    }
  /** A live Move-In to carry on with. */
  | {
      kind: "IN_PROGRESS";
      propertyId: string;
      propertyLabel: string;
      inspectionId: string;
      windowEndsAt: string;
    };

/**
 * Everything decidable once a caller IS known.
 *
 * `SIGNED_OUT` is a fact about identity RESOLUTION, not a state of the Move-In
 * — so it is excluded here rather than left as a branch the resolver could
 * theoretically take. Subtracting it makes "the resolver never invents a
 * signed-out answer" a compiler guarantee instead of a convention, and leaves
 * each caller to describe the absence of a caller in its own terms: the web
 * page redirects to sign-in, the /v1 route has already answered 401.
 */
export type ResolvedMoveInEntryState = Exclude<MoveInEntryState, { kind: "SIGNED_OUT" }>;

/**
 * Resolve the entry state for a caller who has ALREADY been identified.
 *
 * `userId` is a verified identity from the caller's own edge — a cookie session
 * for the web action, a bearer token for /v1. It is never a client-supplied
 * value, which is what lets every query below treat it as the access predicate.
 */
export async function resolveMoveInEntryState(
  userId: string,
): Promise<ResolvedMoveInEntryState> {
  const db = supabaseAdmin();

  // Occupancy-first: this is what makes the query incapable of describing a
  // home the caller does not occupy.
  const { data: occupancies } = await db
    .from("property_occupancies")
    .select("id, property_id, starts_on, properties!inner(id, address_line1, post_town, postcode, status)")
    .eq("user_id", userId)
    .eq("status", "ACTIVE")
    .order("starts_on", { ascending: false });

  const live = (occupancies ?? []).find((o) => {
    const p = o.properties as unknown as { status: string } | null;
    return p?.status === "ACTIVE";
  });

  // ── THE COHORT GATES CREATING, NOT PARTICIPATING ──────────────────────────
  // Checked HERE rather than at the top, and only for someone with no home.
  //
  // The gate used to be the first line of this function, which quietly killed
  // the growth loop: a housemate invited to a property would arrive with a
  // valid ACTIVE occupancy and be told the product wasn't available on their
  // account. One acquisition can become five users only if the other four can
  // actually get in.
  //
  // Being invited to a property IS the authorisation — the inviter had to hold
  // manage rights, the invitation was minted server-side against a bounded
  // start date, and accepting it created a real occupancy. Requiring a cohort
  // row on top of that would mean the founder could invite people who then
  // could not use what they were invited to.
  //
  // The beta stays controlled because the cohort still gates every path that
  // CREATES a property, its rooms, or an inspection. A stranger cannot start
  // one; a housemate can join one.
  if (!live) {
    if (!(await isBetaCohortMember(userId))) return { kind: "NOT_IN_BETA" };
    return { kind: "NO_PROPERTY" };
  }

  const property = live.properties as unknown as {
    id: string; address_line1: string; post_town: string | null; postcode: string;
  };
  const label = [property.address_line1, property.post_town, property.postcode]
    .filter(Boolean).join(", ");

  // Every inspection that is NOT terminal — which is exactly the set 0029's
  // partial unique index treats as occupying the one-live-Move-In slot.
  //
  // These must be the same set. When they were written separately this query
  // omitted READY and REVIEW, so a record in either was invisible here while
  // still blocking a new one: the hub offered "Start your Move-In Record" and
  // the insert failed on 23505 every time, permanently. Surfacing it is what
  // makes it reachable — and therefore reopenable or cancellable.
  const { data: inspection } = await db
    .from("property_inspections")
    .select("id, status, window_starts_at, window_ends_at")
    .eq("property_id", property.id)
    .in("status", [...LIVE_MOVE_IN_STATUSES])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!inspection) {
    const { count } = await db
      .from("property_rooms")
      .select("id", { count: "exact", head: true })
      .eq("property_id", property.id);
    return {
      kind: "NO_INSPECTION",
      propertyId: property.id,
      propertyLabel: label,
      roomCount: count ?? 0,
    };
  }

  return {
    kind: "IN_PROGRESS",
    propertyId: property.id,
    propertyLabel: label,
    inspectionId: inspection.id,
    windowEndsAt: inspection.window_ends_at,
  };
}

/**
 * "You have until 4 September to finish this." — the renter-facing end of the
 * inspection window.
 *
 * The WINDOW is a security bound (0029 caps it at 90 days) but the DATE is just
 * a deadline, and a deadline is useful. What is never shown is the ceiling
 * itself, or how it was derived.
 */
export function formatWindowEnd(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
