// GET /api/v1/addresses?postcode=XXX — postcode address lookup for native clients.
//
// ── WHY THIS EXISTS WHEN /api/address ALREADY DOES ─────────────────────────
// The web widget's route is unauthenticated, and every call it serves is a PAID
// request to Ideal Postcodes. That is acceptable-ish for a same-origin browser
// widget behind our own pages; it is not acceptable as a versioned endpoint that
// a shipped mobile build advertises, because the first person to find it can
// spend our address budget from a shell script with no account at all. So this
// version is the same lookup with the two things the public one cannot have: a
// verified caller, and a per-caller ceiling on spend.
//
// The public route is deliberately left alone — the waitlist review flow still
// renders its bare `{ addresses }` shape, and changing that shape to gain an
// envelope would break a working surface to tidy a contract.
//
// ── AUTHORISATION: AUTHENTICATION *IS* THE BOUNDARY HERE ───────────────────
// Stated explicitly because its absence otherwise looks like an omission.
// There is no `getPropertyAuthority` call below and there should not be: a
// postcode is not a user-owned resource, there is no row to be authorised
// against, and no property exists yet at the point a renter is searching for
// the address of one. What must be bounded is the COST and the abuse surface,
// not the readership — so the boundary is "a verified actor, throttled",
// and inventing a cohort or property gate to look thorough would gate a step
// that every signed-in person legitimately performs.
//
// ── DISCLOSURE, UNCHANGED FROM THE PUBLIC ROUTE ────────────────────────────
// Latitude, longitude, UPRN and country never appear in the body. That is not
// re-implemented here: the projection is `toAddressChoice`, the seam's own
// browser-safe shape, and never a hand-built object literal — a literal is a
// second copy of the disclosure rule that drifts the first time the provider
// gains a field. One caveat, stated rather than hidden: `AddressChoice.id` is
// the provider's opaque per-address key, which falls back to `uprn` when the
// provider omits `udprn` (see `mapAddress` in ideal-postcodes.ts). The labelled
// `uprn` field is never sent; the opaque id is the existing round-trip contract
// the client hands back at property creation, and diverging from it here would
// break that round trip.
//
// POSTCODE-ONLY, by product decision. There is no free-text search parameter
// and adding one is a product change, not a route change.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import { z } from "zod";

import {  } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { fail, ok } from "@/lib/api/v1/response";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getAddressProvider } from "@/lib/address/ideal-postcodes";
import {
  UK_POSTCODE_RE,
  normalisePostcode,
  toAddressChoice,
  type AddressChoice,
} from "@/lib/address/types";

// Talks to an external API over the network and builds a service-role client.
export const runtime = "nodejs";

// Per-actor and rate-limited at request time. Never prerendered.
export const dynamic = "force-dynamic";

// ── THE CEILING IS A COST CONTROL, NOT AN ERGONOMIC ONE ────────────────────
// Every call past the cache-less envelope is a billable upstream request, so
// the number to reason about is worst-case spend per account: 20 per 10 minutes
// caps one credential at 120 paid lookups an hour. A renter finding one address
// makes one to five calls, so the limit is invisible to real use and the abuse
// case is bounded without an operator having to notice it.
const LOOKUP_RATE_WINDOW_SECONDS = 600;
const LOOKUP_RATE_MAX = 20;

/**
 * The body's shape is the promise. Named so a change to it is a deliberate edit
 * to a versioned contract rather than an incidental object-literal tweak, and an
 * object rather than a bare array so a later field cannot force a breaking
 * change on clients that only ever wanted the list.
 */
type AddressLookupPayload = { addresses: AddressChoice[] };

/**
 * The one accepted input.
 *
 * Normalisation happens BEFORE the shape test, via the seam's own
 * `normalisePostcode`, so "sw1a 1aa" and "SW1A1AA" are the same query — a route
 * that rejected the spaced form would refuse the way people actually type. The
 * regex is imported rather than restated; a second copy of a validation rule is
 * a second answer to "is this a postcode" waiting to disagree.
 */
const PostcodeQuery = z
  .string()
  .transform(normalisePostcode)
  .refine((value) => UK_POSTCODE_RE.test(value), "Not a UK postcode.");

export const GET = withReadyActor(async (userId, request) => {
  const parsed = PostcodeQuery.safeParse(
    new URL(request.url).searchParams.get("postcode") ?? "",
  );
  if (!parsed.success) {
    // Missing and malformed collapse into one refusal on purpose: the caller's
    // move is identical, and the message names the expected form rather than
    // reporting which of our two checks it fell out of.
    return fail("BAD_REQUEST", 400, "Enter a UK postcode, like SW1A 1AA.");
  }
  const postcode = parsed.data;

  // ── THROTTLE AFTER VALIDATION, BEFORE SPEND ──────────────────────────────
  // Order matters in both directions. After validation, because a typo costs us
  // nothing upstream and must not burn a quota the renter will need on their
  // next attempt. Before the provider call, because the provider call is the
  // entire thing being rationed.
  //
  // The bucket is keyed on the USER ALONE and deliberately not on the postcode:
  // including it would hand an abuser an unlimited budget for the price of
  // incrementing a character, which is precisely the pattern this exists to
  // stop. Only the service role may execute this RPC (migration 0025), hence
  // the admin client — it reads and writes nothing else here.
  const db = supabaseAdmin();
  const { data: allowed, error: rlError } = await db.rpc("rate_limit_hit", {
    p_bucket: `v1-address:${userId}`,
    p_window_seconds: LOOKUP_RATE_WINDOW_SECONDS,
    p_max: LOOKUP_RATE_MAX,
  });
  if (rlError || allowed === false) {
    // A limiter that is failing outright is not a reason to let spend through,
    // so a fault denies exactly as an exceeded window does — but it is logged,
    // because "the throttle is broken" and "someone is hammering us" produce
    // the same response and must not produce the same diagnosis.
    if (rlError) {
      console.error("[v1/addresses] rate_limit_hit failed:", rlError.message);
    }
    return fail(
      "RATE_LIMITED",
      429,
      "That's a lot of address searches. Give it a minute and try again.",
    );
  }

  // No AbortSignal is forwarded from the request. An abort surfaces from the
  // provider as an indistinguishable `provider_error`, so a native client that
  // simply closed its connection would be logged as "address lookup is down" —
  // noise in the one signal that tells an operator the provider really is. It
  // would also save nothing: the upstream request has already been billed by
  // the time a caller gives up.
  const outcome = await getAddressProvider().lookupByPostcode(postcode);

  switch (outcome.kind) {
    case "ok": {
      const payload: AddressLookupPayload = {
        addresses: outcome.addresses.map(toAddressChoice),
      };
      return ok(payload);
    }

    case "not_found": {
      // A well-formed postcode with nothing behind it is an EMPTY LIST, not a
      // 404. The lookup succeeded; the answer is "no addresses". A 404 would
      // tell a client the endpoint was wrong and invite a retry loop against a
      // paid call that will keep answering the same thing.
      const payload: AddressLookupPayload = { addresses: [] };
      return ok(payload);
    }

    case "not_configured":
      // The public route degrades to 200 with a `note` so its widget can stay
      // on screen. This envelope has no note channel, and answering an empty
      // list would tell a renter their postcode has no addresses when in fact
      // our key is missing — a configuration fault reported as a fact about
      // their home.
      //
      // FEATURE_DISABLED was the other candidate and is wrong: that code means
      // a product decision a client can reason about, and it pairs with
      // /v1/capabilities, which publishes no address flag. An absent key is an
      // operator fault, and the client's move is identical to an outage — come
      // back later with the same request. That is UNAVAILABLE.
      console.error("[v1/addresses] address provider is not configured");
      return fail(
        "UNAVAILABLE",
        503,
        "Address search isn't available right now. Please try again later.",
      );

    case "provider_error":
      // The reason is logged and never returned. It can name a provider status
      // code (a depleted or disabled key is the failure an operator can
      // actually fix), which is diagnostics, not something a renter can act on.
      // The key appears in neither branch — the seam never puts it in a reason.
      //
      // The wording promises nothing about when: this covers account-level
      // faults no amount of retrying fixes, and copy that guarantees a comeback
      // is the product lying politely to someone standing in an empty flat.
      console.error("[v1/addresses] provider error:", outcome.reason);
      return fail(
        "UNAVAILABLE",
        503,
        "We can't search addresses right now. This one's on us — please try again later.",
      );
  }
});
