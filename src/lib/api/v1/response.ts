// The /v1 wire contract: ONE envelope, one closed set of error codes.
//
// ── WHY AN ENVELOPE, AND WHY IT LIVES HERE ─────────────────────────────────
// The routes that exist today each invented their own shape — `{ ready, total }`
// here, a bare object there, a 200 carrying a failure somewhere else. That is
// tolerable for a handful of same-repo fetches and intolerable for a versioned
// API that a shipped mobile build will keep calling long after this code has
// moved on. A client that has to learn a new shape per route ends up with a
// parser per route, and every one of them is a place where a failure is read as
// a success. Every /v1 route returns `ok()` or `fail()` and nothing else, so a
// client writes ONE parser and keeps it forever.
//
// ── THE DISCRIMINANT IS `ok`, NOT THE HTTP STATUS ──────────────────────────
// Status codes get rewritten in transit — proxies, CDNs, service workers and
// at least one mobile HTTP stack will happily hand a caller a 200 that was a
// 502. The body carries its own verdict so the parse never depends on a number
// that something else in the chain may have edited.
//
// ── NO IMPORTS, DELIBERATELY ───────────────────────────────────────────────
// Not `server-only`, not Supabase, not the actor. This module is pure so it can
// be unit-tested directly and so importing it can never drag a service-role
// client into a bundle that had no business holding one.

/**
 * The complete, CLOSED set of machine-readable failure codes for /v1.
 *
 * Closed on purpose. A client switches on these, so every member is permanent
 * and the set stays small enough to enumerate in a handler — a code per
 * internal cause would be a taxonomy of our implementation, published to
 * clients, that then cannot change.
 *
 * The pairing with HTTP status is the caller's (`fail`) because the same code
 * legitimately arrives with different statuses: FEATURE_DISABLED is a 403 when
 * a person lacks the gate and a 503 when the pipeline itself is switched off.
 */
// ── THE SET, AS A CONST ARRAY, SO IT CAN BE READ BY A TOOL ─────────────────
// Shaped like every other enum authority in this codebase (ROOM_TYPES,
// INSPECTION_STATUSES): a `const` array the type is DERIVED from, not a
// hand-written union. Two reasons it is an array and not a union here:
//   - the CI drift check (`scripts/check-openapi-drift.mjs`) reads this literal
//     and set-compares it to the spec's `ApiErrorCode.enum`, so the two cannot
//     drift silently — a regex over a comment-interleaved union was the brittle
//     thing that would be deleted after one false positive;
//   - a runtime value (the codes, in order) is occasionally useful to iterate.
// The array is deliberately comment-free so the check reads a clean block; the
// per-member rationale lives in prose below.
//
//   TOKEN_EXPIRED is split from UNAUTHENTICATED because it is the ONE auth
//   refusal a client acts on differently: refresh the token and retry, rather
//   than sign the person out. Collapsing the two is why native apps sign users
//   out on a blip.
//
//   UNAVAILABLE is "we could not answer" — distinct from INTERNAL, which means
//   "we broke". A dependency being unreachable is retryable with the SAME
//   request; a client that reads it as a defect discards a token that was never
//   rejected.
export const API_ERROR_CODES = [
  "UNAUTHENTICATED",
  "TOKEN_EXPIRED",
  "FORBIDDEN",
  "NOT_FOUND",
  "BAD_REQUEST",
  "CONFLICT",
  "RATE_LIMITED",
  "FEATURE_DISABLED",
  "UNAVAILABLE",
  "INTERNAL",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export type ApiSuccess<T> = { ok: true; data: T };

/**
 * An OPTIONAL, machine-readable elaboration on a failure, additive to the closed
 * `code`/`message` pair.
 *
 * ── WHY THIS EXISTS, AND WHY IT IS NOT A NEW CODE ──────────────────────────
 * The `ApiErrorCode` set is CLOSED, so several distinct domain refusals can
 * legitimately share one wire code (e.g. the England-only jurisdiction refusals
 * all arrive as `BAD_REQUEST`). Today only the human `message` tells them apart,
 * which a native client must not parse. `reason` carries the domain's own kind
 * string verbatim so a client can branch WITHOUT reading prose — without opening
 * the closed code set to a per-cause taxonomy that could then never change.
 *
 * ── STRICTLY ADDITIVE ──────────────────────────────────────────────────────
 * `details` is OMITTED entirely on failures that do not set it — never present
 * as `null` — so an existing client (and every existing test) that sees only
 * `{code,message}` is unaffected. A client MUST tolerate its absence and MUST
 * tolerate a `reason` value it does not recognise.
 */
export type ApiErrorDetails = { reason: string };

export type ApiFailure = {
  ok: false;
  error: { code: ApiErrorCode; message: string; details?: ApiErrorDetails };
};

/** What every /v1 response body is, without exception. */
export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

// ── EVERY /v1 RESPONSE IS PER-ACTOR, SO NOTHING MAY SHARE-CACHE IT ─────────
// These headers are set by the helpers rather than by each route because the
// failure mode is silent and severe: one route forgetting `private` hands one
// signed-in person's answer — their cohort membership, their record — to the
// next caller through a shared cache. Set once, in the only place every route
// passes through, so it cannot be forgotten. `Vary: Authorization` states the
// same fact to any cache that ignores `private`.
const ENVELOPE_HEADERS: Record<string, string> = {
  "Cache-Control": "private, no-store",
  Vary: "Authorization",
};

/**
 * A successful /v1 response.
 *
 * The payload is nested under `data` rather than spread at the top level so
 * adding a future envelope-level field can never collide with a route's own
 * key, and so `ok`/`error` mean exactly one thing at every depth.
 *
 * ── `undefined` IS REFUSED, AND ALSO REPAIRED ──────────────────────────────
 * `JSON.stringify` DELETES a key whose value is undefined, so `ok(undefined)`
 * would put `{"ok":true}` on the wire — a body with no `data` at all, which the
 * one parser every client is promised would read as malformed. That is one
 * `ok(await findSomething())` away in any future route. The signature forbids
 * it (hence `null`, explicitly, for "nothing to send"), and the normalisation
 * below keeps the wire honest when the type is bypassed by an `any`, a cast or
 * a JavaScript caller.
 */
export function ok<T extends NonNullable<unknown> | null>(
  data: T,
  status: SuccessStatus = 200,
): Response {
  const body: ApiSuccess<T> = { ok: true, data: (data === undefined ? null : data) as T };
  return Response.json(body, { status, headers: ENVELOPE_HEADERS });
}

/**
 * The success statuses a /v1 route may return.
 *
 * ── WHY AN ENUMERATION AND NOT `number` ────────────────────────────────────
 * The discriminant is `ok`, not the status (see above), so the status carries
 * no meaning a client parses — which is exactly why it must not be free-form.
 * An open `number` invites a 204 (which cannot carry the envelope at all, since
 * a 204 body is discarded) or a 3xx, and the one parser every client is
 * promised would then receive something that is not an envelope.
 *
 * 201 exists because `POST /v1/properties` genuinely creates one, and 202
 * because requesting an AI run is asynchronous and answering 200 would claim a
 * result that does not exist yet.
 */
export type SuccessStatus = 200 | 201 | 202;

/**
 * A failed /v1 response.
 *
 * `code` is for the client's logic and `message` is for a human — never the
 * other way round. The message must be safe to display: no database detail, no
 * environment variable names, no internal identifiers. Callers pass the status
 * explicitly because only they know which of a code's legitimate statuses
 * applies; a table here would guess.
 *
 * ── `details` IS OPTIONAL AND, WHEN ABSENT, LEAVES NO KEY ───────────────────
 * The key is added to `error` ONLY when a caller passes `details`, so a failure
 * that does not set it serialises to exactly `{code,message}` — the same bytes
 * every existing client already parses. It is never emitted as `null`:
 * `JSON.stringify` keeps `null` but drops an absent key, and the contract is
 * "absent, not null" so a client can rely on `"details" in error`.
 */
export function fail(
  code: ApiErrorCode,
  status: number,
  message: string,
  details?: ApiErrorDetails,
): Response {
  const error: ApiFailure["error"] = { code, message };
  if (details !== undefined) error.details = details;
  const body: ApiFailure = { ok: false, error };
  return Response.json(body, { status, headers: ENVELOPE_HEADERS });
}

// ── THE CONTRACT CONSTANTS LIVE WITH THE ENVELOPE ──────────────────────────
// "Which version is this API" and "which builds does it still serve" are two
// answers a client must be able to trust to agree with each other. Kept beside
// the envelope — the one module every /v1 route already imports — because a
// second home for either is how two answers appear and start to disagree.

/**
 * Identifies the contract, not the deployment. It changes only on a BREAKING
 * change to the envelope or to a route's payload, which is also when the path
 * segment changes — so a client can compare this to the `/v1` it called and
 * detect being served by something it does not understand.
 */
export const V1_API_VERSION = "v1";

/**
 * The oldest client build this API still serves correctly.
 *
 * Published so a client can tell the difference between "this feature is off
 * for you" and "you are too old to be asking" — the two produce identical
 * refusals otherwise, and only one of them is fixed by updating the app. A
 * monotonic integer, never a semver string: builds are ordered, and comparing
 * version strings on a phone is a bug generator.
 *
 * Raise this ONLY when an older build would misbehave, never merely because a
 * newer one exists — every raise strands installs that still work.
 */
export const MINIMUM_SUPPORTED_CLIENT_BUILD = 1;
