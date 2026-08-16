// GET /api/v1/entry-state — "where do I resume?"
//
// ── ONE CALL DECIDES THE HOME SCREEN ───────────────────────────────────────
// The alternative is a client assembling this from three calls — do I have a
// property, does it have rooms, is there a live Move-In — and every client that
// does so re-derives the precedence rules and eventually gets one wrong. The
// states are mutually exclusive and the server already knows which one applies,
// so it answers with the state, not with the facts to reconstruct it.
//
// ── AUTHORISATION: THE PREDICATE IS THE CHECK, AND IT IS NOT WEAKENED ───────
// `withActor` answers WHO is calling and nothing else. What makes this route
// safe is that `resolveMoveInEntryState` reads OCCUPANCY-FIRST, keyed on the
// caller's own user id — there is no shape of that query that can describe a
// home this person does not occupy, so there is nothing further for the route
// to authorise. Deliberately absent, and each absence is a decision:
//
//   • No property-authority call. This route names no property; it DISCOVERS
//     the caller's own. A `getPropertyAuthority` here would need an id the
//     caller supplied, which would turn a self-describing read into a lookup
//     of somebody else's home.
//   • No cohort gate at the top. `NOT_IN_BETA` is resolved INSIDE, and only for
//     someone with no home, because being invited to a property is itself the
//     authorisation (see the long note in `entry-state.ts`). Hoisting the
//     cohort check here would re-break the growth loop that note describes, and
//     would do it only for phones.
//   • No 403 for NOT_IN_BETA. It is a 200 carrying a state. This endpoint's job
//     is to describe where someone stands, and "not open to you yet" is
//     something a home screen must render calmly — a refusal would make the app
//     show an error for an account that is working exactly as intended.
//
// ── SIGNED_OUT STAYS ON THE WIRE, AND IS UNREACHABLE THROUGH HERE ──────────
// The union has five members and this route can only ever produce four: the
// handler does not run without a verified bearer token, and no token is already
// a 401 before any of this. `SIGNED_OUT` is therefore dead through this path —
// the type below says so, since `resolveMoveInEntryState` returns the union
// MINUS that member.
//
// It is still published, because the shipped iOS build already renders a
// `.signedOut` case with a sign-in call to action. Removing the member from the
// contract would not simplify anything; it would orphan code that exists, and
// an older build decoding a union it was compiled against is not a place to
// economise. A client that never sees it loses nothing; one that has it keeps
// working. What a client must NOT do is treat a 401 as equivalent — those are
// two different facts and only one of them arrives with a body.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import {  } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { ok } from "@/lib/api/v1/response";
import { resolveMoveInEntryState } from "@/lib/property/entry-state";
import type { MoveInEntryState } from "@/lib/property/entry-state";

// Service-role reads, plus a cohort check that may perform a one-time identity
// adoption through the Supabase admin SDK. Neither runs on the edge runtime.
export const runtime = "nodejs";

// The answer is per-actor and reflects live database state. Never prerendered.
export const dynamic = "force-dynamic";

/**
 * The body's shape is the promise.
 *
 * Widened to the FULL five-member union rather than the four the resolver can
 * return, so this declaration states what a client may receive over the life of
 * the contract — not what today's code path happens to reach. Narrowing it to
 * the reachable four would read as a contract change the next time someone
 * looked at it.
 */
type EntryStatePayload = MoveInEntryState;

export const GET = withReadyActor(async (userId) => {
  const state: EntryStatePayload = await resolveMoveInEntryState(userId);

  // The payload is ids, a display label, a room count and a deadline. Nothing
  // else may join it: no coordinates, distance or anchor row (they are
  // deny-all by design), no occupancy or tenancy id, no housemate, no object
  // path. `propertyLabel` is the caller's own address, already server-formatted
  // — the same string the web hub shows the same person.
  return ok(state);
});
