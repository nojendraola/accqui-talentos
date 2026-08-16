// POST /api/v1/properties — create a home from a chosen address.
//
// ── WHAT THIS ROUTE IS AND IS NOT ──────────────────────────────────────────
// It is a TRANSPORT plus a ceiling on spend. Every rule that decides whether
// this may happen — cohort membership, the server-side re-resolution of the
// address, the England-only jurisdiction refusal, the duplicate resolver that
// only ever looks at homes this caller already occupies, the anchor and
// occupancy writes — lives in `createPropertyForUser`, which the web server
// action calls with the same arguments. Nothing is re-decided here, and nothing
// may be: a check written twice is a check that gets weakened once.
//
// `withActor` answers WHO is calling and stops there. It does not authorise,
// and this handler must never be read as if it did — the service role bypasses
// RLS, so the in-code checks inside the service module ARE the boundary.
//
// ── THE ONE THING THIS ROUTE OWNS: SPEND ───────────────────────────────────
// Creating a property makes a PAID Ideal Postcodes request. The web flow has
// never been throttled and moving a limiter into the shared function would
// impose a new ceiling on it as a side effect of an extraction, so the limiter
// lives here, on the surface a shipped mobile build advertises to anyone who
// can read a URL.
//
// ── WHAT THE CALLER CANNOT SEND ────────────────────────────────────────────
// A coordinate, a jurisdiction, an occupancy source, a `can_manage`, or another
// person's id. Not because they are validated away — because
// `CreatePropertyInput` has nowhere to put them. That is stronger than a
// rejection: an unrepresentable field cannot be forgotten in a future edit.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import { z } from "zod";

import { ApiError, readJson } from "@/lib/api/v1/route";
import { withReadyActor } from "@/lib/api/v1/ready";
import { fail, ok } from "@/lib/api/v1/response";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { UK_POSTCODE_RE, normalisePostcode } from "@/lib/address/types";
import { isIsoDate } from "@/lib/property/occupancy";
import { createPropertyForUser } from "@/lib/property/setup";

// The cohort lookup, the address provider call and every write need the
// service-role client and the Supabase admin SDK.
export const runtime = "nodejs";

// A write, resolved per-actor at request time. Never prerendered, never cached.
export const dynamic = "force-dynamic";

// ── THE CEILING IS A COST CONTROL, NOT AN ERGONOMIC ONE ────────────────────
// Every accepted request past the cohort gate is a billable upstream lookup.
// Sized for the honest failure case rather than the attacker: a renter picks
// the wrong flat, hits the England-only refusal on a Welsh address, or retries
// through a provider blip — a handful of attempts in a sitting, and setting up
// a second home later is another handful. 10 an hour is invisible to that and
// bounds one credential to 240 paid lookups a day. Scoped to the user, never to
// the postcode: keying on anything the caller varies freely hands an abuser an
// unlimited budget for the price of incrementing a character.
const CREATE_RATE_WINDOW_SECONDS = 3600;
const CREATE_RATE_MAX = 10;

/**
 * The body. Three fields, all of them the caller's to choose, none of them a
 * fact the server will take their word for.
 *
 * Not `.strict()`: unknown keys are STRIPPED by default, and rejecting them
 * would turn any envelope field a future client build sends (a build number, a
 * request id) into a 400 on the one screen that creates a home. The guarantee
 * that matters is structural — `createPropertyForUser` has no parameter through
 * which anything else could arrive.
 */
const CreatePropertyBody = z.object({
  // Normalised through the address seam's own function BEFORE the shape test,
  // so "se1 7pb" and "SE17PB" are the same request. The regex is imported, not
  // restated — a second copy of "is this a postcode" is a second answer waiting
  // to disagree with the lookup route's.
  postcode: z
    .string()
    .transform(normalisePostcode)
    .refine((value) => UK_POSTCODE_RE.test(value), "Not a UK postcode."),
  // OPAQUE. Never parsed here, and bounded only so an absurd string cannot ride
  // into a provider query; what it means is the provider's business, and the
  // server re-resolves it precisely so the coordinate is not client-supplied.
  addressId: z.string().trim().min(1).max(256),
  // The date rule (a year back, a year forward) belongs to the domain and is
  // applied there. This only asks whether it is a calendar date at all, using
  // the same `isIsoDate` the occupancy arithmetic uses — an ISO date is not a
  // regex opinion, it is the type `starts_on` is stored in.
  startsOn: z.string().refine(isIsoDate, "Not a calendar date."),
});

export const POST = withReadyActor(async (userId, request) => {
  const body = await readJson(request);
  const parsed = CreatePropertyBody.safeParse(body);
  if (!parsed.success) {
    // The field name, and nothing else. Zod's issue text names internal
    // expectations and paths; useful in a log, noise to a client, and a habit
    // that eventually leaks a schema detail nobody meant to publish.
    // `map(String)` before joining: a zod path element is a PropertyKey, and
    // joining a symbol throws — turning a 400 we meant to send into a 500.
    const field = parsed.error.issues[0]?.path.map(String).join(".") || "request body";
    throw ApiError.badRequest(`Check the "${field}" you sent and try again.`);
  }

  // ── THROTTLE AFTER VALIDATION, BEFORE SPEND ──────────────────────────────
  // After validation, because a malformed request costs us nothing upstream and
  // must not burn a quota the renter needs on their next attempt. Before the
  // domain call, because the provider request inside it is the entire thing
  // being rationed.
  //
  // This runs BEFORE the cohort gate, unlike `capture-actions.ts` which
  // deliberately throttles after authorisation. The reason that ordering exists
  // there does not apply here: `withActor` has already verified this caller, and
  // a bucket keyed on their own id cannot be a probe signal about anyone else.
  // Only the service role may execute this RPC (migration 0025), hence the admin
  // client — it reads and writes nothing else on this path.
  const db = supabaseAdmin();
  const { data: allowed, error: rlError } = await db.rpc("rate_limit_hit", {
    p_bucket: `v1-property-create:${userId}`,
    p_window_seconds: CREATE_RATE_WINDOW_SECONDS,
    p_max: CREATE_RATE_MAX,
  });
  if (rlError || allowed === false) {
    // A limiter that is failing outright is not a reason to let spend through,
    // so a fault denies exactly as an exceeded window does — but it is logged,
    // because "the throttle is broken" and "someone is hammering us" produce the
    // same response and must not produce the same diagnosis.
    if (rlError) {
      console.error("[v1/properties] rate_limit_hit failed:", rlError.message);
    }
    return fail(
      "RATE_LIMITED",
      429,
      "That's a lot of homes in a short time. Give it a while and try again.",
    );
  }

  const outcome = await createPropertyForUser(userId, parsed.data);
  if (!outcome.ok) throw toApiError(outcome);

  // 201: a home now exists at a new identity — or, when `resolvedExisting` is
  // true, the one this caller already had. Both are 201 on purpose. The
  // alternative, 200 for the resolved case, would publish "does this person
  // already live here?" in the status line, where a client that ignores the
  // body still sees it; and the body already answers it honestly for the client
  // that is meant to.
  //
  // `?? false` is not defensive noise. `resolvedExisting` is optional on the
  // in-app type and REQUIRED on the wire: a generated client must not have to
  // treat "absent" and "false" as the same thing before deciding whether to say
  // "we've made it" or "we found the one you had".
  return ok(
    {
      propertyId: outcome.data.propertyId,
      occupancyId: outcome.data.occupancyId,
      hasAnchor: outcome.data.hasAnchor,
      resolvedExisting: outcome.data.resolvedExisting ?? false,
    },
    201,
  );
});

type Refusal = Extract<Awaited<ReturnType<typeof createPropertyForUser>>, { ok: false }>;

/**
 * Translate a domain refusal into an HTTP one.
 *
 * ── EXHAUSTIVE BY CONSTRUCTION, WITH NO `default` ──────────────────────────
 * A `default` branch is where a refusal added later lands silently, and it
 * would land as whatever that branch happens to be — most likely a 500,
 * reporting a perfectly good refusal as our defect. There is none: the switch
 * covers the closed `CreatePropertyRefusal` union and the declared return type
 * excludes `undefined`, so adding a refusal to the service module fails to
 * compile here until someone decides what it means over HTTP.
 *
 * The MESSAGE is always the domain's own. Writing renter-facing words a second
 * time here is how the app and the website end up explaining the same refusal
 * differently to the same person — and the one string that must never appear,
 * the Postgres driver's message, is already confined to a `console.error`
 * inside the module.
 *
 * Exported for the wire-contract unit test, which asserts the reason threading
 * directly rather than driving the whole authenticated handler.
 */
export function toApiError(outcome: Refusal): ApiError {
  switch (outcome.reason) {
    case "NOT_IN_BETA":
      // FEATURE_DISABLED at 403, never FORBIDDEN: nothing about this caller's
      // permissions is at issue and no resource is being named — refusing to
      // create anything discloses nothing about what exists. FORBIDDEN would
      // prompt a client to offer a different sign-in, which fixes nothing.
      // /v1/capabilities already reports `betaCohort` to an authenticated
      // caller, so this tells them nothing they cannot already ask for.
      return ApiError.featureDisabled(outcome.message, 403);

    case "NO_ADDRESS_CHOSEN":
    case "ADDRESS_NOT_FOUND":
    case "INVALID_START_DATE":
    case "UNSUPPORTED_JURISDICTION":
    case "JURISDICTION_UNRESOLVED":
      // All BAD_REQUEST, because the error set is CLOSED and none of these has
      // a code of its own. The jurisdiction pair sits here rather than under
      // FEATURE_DISABLED because the refusal is about the ADDRESS the caller
      // sent, not about a switch we could turn on for them: England-only is the
      // product's scope, and a client that retried on a feature flag would
      // retry forever. The `message` names the nation for the person reading it.
      //
      // `details.reason` carries the domain kind VERBATIM (`outcome.reason`, one
      // of the five literals in this branch) so a native client can branch on
      // the jurisdiction refusal WITHOUT parsing prose — additively, without a
      // new wire `code`. The zod/body-shape `BAD_REQUEST` above passes no
      // details, so a malformed body stays exactly `{code,message}`.
      return ApiError.badRequest(outcome.message, { reason: outcome.reason });

    case "PROVIDER_UNCONFIGURED":
    case "PROVIDER_ERROR":
      // UNAVAILABLE, not INTERNAL. "We could not answer" is retryable with the
      // SAME request and the same token; a client reading it as a defect
      // discards a credential that was never rejected. 503 covers both an
      // absent API key and a provider that answered badly — one is our
      // deployment and one is theirs, and the caller's move is identical.
      return new ApiError("UNAVAILABLE", 503, outcome.message);

    case "CREATE_FAILED":
      // The only branch that is genuinely our defect. The message is the
      // domain's generic product string; the driver's text stayed in the log.
      return new ApiError("INTERNAL", 500, outcome.message);
  }
}
