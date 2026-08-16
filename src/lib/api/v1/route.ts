// The one way a /v1 route becomes an authenticated handler.
//
// ── WHY THIS EXISTS AT ALL ─────────────────────────────────────────────────
// `capabilities/route.ts` hand-rolled its actor handling: resolve, split
// EXPIRED from the rest, catch the unavailable-verifier throw, fall through to
// a generic 500. That is correct and it is about thirty lines. Copying it into
// every new route means the security boundary is re-implemented per file, and
// the failure is silent in the worst direction — a route that forgets the
// try/catch turns a Supabase blip into a 500, a route that maps every
// rejection to UNAUTHENTICATED signs people out on an expired token, and a
// route that forgets to await `resolveActor` gets a truthy Promise and
// authenticates everyone.
//
// So the boundary is written once. A handler here cannot run without a
// verified userId, because it is only ever called with one.
//
// ── WHAT THIS DELIBERATELY DOES NOT DO ─────────────────────────────────────
// It does not authorise. `resolveActor` answers WHO is calling and nothing
// else; whether that person may touch this property, inspection or room is an
// in-code check inside the handler, against the service role. AGENTS.md is
// explicit that the service role bypasses RLS, so a missing check is a missing
// boundary — this wrapper must never be mistaken for one.
import "server-only";

import {
  ActorVerificationUnavailableError,
  resolveActor,
} from "@/lib/auth/actor";
import { fail, type ApiErrorDetails } from "@/lib/api/v1/response";

/** A handler that has already been given a verified caller. */
export type ActorHandler = (
  userId: string,
  request: Request,
  context: RouteContext,
) => Promise<Response>;

/**
 * Dynamic path segments, already awaited.
 *
 * Next hands route handlers `{ params: Promise<...> }` in this version, and a
 * forgotten `await` yields a Promise whose `.propertyId` is `undefined` — which
 * reads as "no id supplied" rather than as the bug it is. Awaiting it here
 * means a handler can only ever see resolved values.
 */
export type RouteContext = { params: Record<string, string> };

type NextRouteArgs = { params: Promise<Record<string, string>> };

/**
 * Wrap a handler so it runs only for a verified caller.
 *
 * Usage:
 *   export const GET = withActor(async (userId, request, { params }) => { … });
 */
export function withActor(handler: ActorHandler) {
  return async function route(
    request: Request,
    args?: NextRouteArgs,
  ): Promise<Response> {
    try {
      // `request.headers`, not the request: the resolver is typed on "something
      // that can answer what the Authorization header is", so no framework
      // type reaches it and a test can hand it a bare `Headers`.
      const actor = await resolveActor(request.headers);
      if (!actor.ok) {
        // MISSING, MALFORMED and INVALID differ only in how far a bad
        // credential got — useful in a log, harmful in a response, and the
        // client's move is identical for all three. EXPIRED is the one split
        // worth publishing: refresh and retry, rather than sign the person out.
        return actor.reason === "EXPIRED"
          ? fail("TOKEN_EXPIRED", 401, "Your session has expired.")
          : fail("UNAUTHENTICATED", 401, "Sign in to continue.");
      }

      const params = args?.params ? await args.params : {};
      return await handler(actor.userId, request, { params });
    } catch (error) {
      // "We could not check the token" is not "the token is bad". Auth being
      // unreachable arrives as a throw precisely so it cannot be mistaken for a
      // verdict: 401 here would make a Supabase outage look like a rejected
      // credential and sign every native client out.
      if (error instanceof ActorVerificationUnavailableError) {
        return fail(
          "UNAVAILABLE",
          503,
          "We couldn't check your sign-in. Try again shortly.",
        );
      }
      if (error instanceof ApiError) return error.toResponse();

      // Whatever else broke, the client learns only that it broke. A thrown
      // Supabase or config error carries connection strings and table names in
      // its message, and this is the one place that message would escape.
      return fail("INTERNAL", 500, "Something went wrong. Try again.");
    }
  };
}

/**
 * A refusal a handler can throw from anywhere in its call stack.
 *
 * Returning `fail(...)` is preferred and reads better at the top level. This
 * exists for the depth case: a shared authority check three calls down cannot
 * return a Response to a caller that is expecting a value, and threading an
 * error union through every helper to express "this person may not" is how the
 * check ends up being skipped at one call site.
 *
 * The message must be safe to display: no database detail, no environment
 * variable names, no internal identifiers.
 */
export class ApiError extends Error {
  constructor(
    readonly code: Parameters<typeof fail>[0],
    readonly status: number,
    message: string,
    // OPTIONAL, additive machine-readable elaboration (see `ApiErrorDetails`).
    // Threaded straight to `fail`, so it is emitted only when a caller sets it
    // and the depth-throw path (`toResponse`) carries it exactly like a direct
    // `fail(...)` would.
    readonly details?: ApiErrorDetails,
  ) {
    super(message);
    this.name = "ApiError";
  }

  toResponse(): Response {
    return fail(this.code, this.status, this.message, this.details);
  }

  static forbidden(message = "You don't have access to this.") {
    return new ApiError("FORBIDDEN", 403, message);
  }

  static notFound(message = "We couldn't find that.") {
    return new ApiError("NOT_FOUND", 404, message);
  }

  static badRequest(message: string, details?: ApiErrorDetails) {
    return new ApiError("BAD_REQUEST", 400, message, details);
  }

  static conflict(message: string) {
    return new ApiError("CONFLICT", 409, message);
  }

  /**
   * A feature that is switched off. 403 when this person lacks the gate, 503
   * when the pipeline itself is dark — the same code with different statuses,
   * which is why `fail` takes the status from the caller.
   */
  static featureDisabled(message: string, status: 403 | 503 = 403) {
    return new ApiError("FEATURE_DISABLED", status, message);
  }
}

/**
 * Parse a required UUID path segment, or refuse.
 *
 * ── WHY THIS IS NOT JUST A REGEX AT EACH CALL SITE ─────────────────────────
 * Every id in this API is a client-supplied lookup key, never an assertion
 * (AGENTS.md). Handing an unvalidated string to Postgres as a uuid produces a
 * 22P02 that surfaces as a 500 — a malformed request reported as our defect,
 * with the driver's message attached. Validating at the edge makes it the 400
 * it actually is.
 */
export function requireUuid(value: string | undefined, field: string): string {
  const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw ApiError.badRequest(`A valid ${field} is required.`);
  }
  return value;
}

/**
 * The one shape a client `Idempotency-Key` may take: 8–128 characters of
 * `[A-Za-z0-9_-]`.
 *
 * ── DECLARED ONCE, SHARED WITH THE DOMAIN ──────────────────────────────────
 * The edge (`requireIdempotencyKey`, below) and the domain backstop in
 * `setup.ts` must agree to the character — a key the edge accepts and the domain
 * refuses is a 400 with the wrong reason, and the reverse is worse. So the
 * pattern lives here, next to `requireUuid`'s, and both validators read it. The
 * bound matches `property_media.idempotency_key` (migration 0031) and
 * `FINDING_IDEMPOTENCY_MIN/MAX`; the charset is the STRICTER `[A-Za-z0-9_-]` a
 * `crypto.randomUUID()` and a URL-safe token both satisfy, deliberately without
 * the `.` and `:` that the findings key tolerates.
 */
export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * Read and validate a required `Idempotency-Key` request header, or refuse.
 *
 * ── WHY A HEADER, AND WHY REQUIRED ─────────────────────────────────────────
 * It is transport-level dedup metadata, not part of any domain payload, so the
 * body stays a pure representation of the resource and the request hash is
 * computed over that pure payload. `Headers.get` is case-insensitive, so the
 * caller may send `Idempotency-Key`, `idempotency-key` or any casing.
 *
 * Absent or malformed is a `BAD_REQUEST` with `details.reason` set to
 * `INVALID_IDEMPOTENCY_KEY`, so a native client can branch on the machine reason
 * WITHOUT parsing prose — additively, without opening the closed wire-code set.
 * `null` is handled as well as `undefined` because `Headers.get` returns
 * `string | null`.
 */
export function requireIdempotencyKey(value: string | null | undefined): string {
  if (typeof value !== "string" || !IDEMPOTENCY_KEY_RE.test(value)) {
    throw ApiError.badRequest(
      "Send an Idempotency-Key header (8–128 characters of A–Z, a–z, 0–9, _ or -).",
      { reason: "INVALID_IDEMPOTENCY_KEY" },
    );
  }
  return value;
}

/**
 * Read and parse a JSON body, or refuse.
 *
 * An absent, empty or malformed body is a BAD_REQUEST, not a 500. `request
 * .json()` throws a SyntaxError on empty input, which is the single most
 * common way a write route returns 500 for a request that was simply wrong.
 */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw ApiError.badRequest("Send a JSON body.");
  }
}
