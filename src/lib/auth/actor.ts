// Who is calling the v1 API. The bearer token decides, and nothing else does.
//
// SERVER-ONLY. Resolving an actor is a boundary decision; a copy of it running
// in the browser would be a decision made by the party it is meant to gate.
import "server-only";

import {
  applicationDefault,
  getApps,
  initializeApp,
  type App,
} from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { createClient } from "@supabase/supabase-js";

// ── WHY NOT `supabaseServer()` ──────────────────────────────────────────────
// The obvious move is to reuse `src/lib/supabase/server.ts`. It would compile,
// it would return a user, and it would be wrong. That client is
// `createServerClient` from @supabase/ssr, whose whole reason to exist is
// cookie-backed sessions: it reads identity from the request's cookies and
// IGNORES an Authorization header entirely. Point the v1 API at it and a
// request carrying no bearer token — or someone else's — still resolves to
// whoever the browser happens to be signed in as, because the cookie answered.
//
// That is not a hypothetical for us. The native clients this API exists for
// share an origin with the web app, so a request from a WebView, or a CSRF-style
// cross-site call from any page, arrives WITH our session cookies attached. A
// cookie fallback would therefore authenticate exactly the requests we most
// need to refuse. So there is no fallback here at all: no cookie read, no
// `getSession()`, no "if the header is absent, try the session". Absent header
// is a refusal, full stop.
//
// ── WHY A PER-CALL CLIENT, AND WHY `getUser(token)` ─────────────────────────
// The client is built inside the verifier and thrown away. A module-scoped
// GoTrueClient carries mutable in-memory session state across requests, which in
// a warm serverless container means one caller's identity can outlive their
// request. Per call, it holds nothing.
//
// The token is passed EXPLICITLY to `auth.getUser(token)` — that overload sends
// it to GoTrue's /user endpoint, so the Auth server verifies the signature,
// issuer and expiry. We never decode the token ourselves to establish identity
// (see the `exp` note further down for the one, non-identity exception).
//
// Deliberately NOT the `accessToken` client option: it disables the auth
// namespace, so `supabase.auth.getUser` is gone and there is nothing left to
// verify with. It is for clients that delegate token management elsewhere, not
// for verifying a token you were handed.

/** The reasons a caller does not get an identity. */
export type ActorFailureReason =
  /** No Authorization header, or an empty one. */
  | "MISSING"
  /** A header that is not a structurally plausible `Bearer <jwt>`. */
  | "MALFORMED"
  /** Verified against Auth and rejected: bad signature, unknown or revoked user. */
  | "INVALID"
  /** Rejected, and the token's own (unverified) `exp` is already past. */
  | "EXPIRED";

/**
 * The whole result. Note what is NOT here: no token, no client, no session, no
 * user object. Callers get an id or a reason. Anything richer would put the
 * credential back in reach of a log line, an error body or a JSON response —
 * the token must not survive this function.
 */
export type ActorResult =
  | { ok: true; userId: string }
  | { ok: false; reason: ActorFailureReason };

/**
 * Anything that can answer "what is the Authorization header?" — a `Request`'s
 * `headers`, a bare `Headers`, or next/headers' ReadonlyHeaders.
 *
 * Typed as the reader rather than the Request so callers pass `request.headers`
 * and tests pass a plain `Headers`, with no framework in between.
 */
export interface HeaderReader {
  get(name: string): string | null | undefined;
}

/**
 * The single impure step, isolated so tests never touch the network.
 *
 * Note the deliberately thin outcome: the seam answers "who" or "no", and never
 * hands back an error object. Everything a rejection *means* is decided by pure
 * code below, where it can be tested.
 */
export type TokenVerifier = (token: string) => Promise<VerifyOutcome>;

export type VerifyOutcome =
  | { verified: true; userId: string }
  | { verified: false };

export interface ResolveActorDeps {
  /** Override the identity-authority call. Injected by tests; unset in production. */
  verify?: TokenVerifier;
  /** Clock, in ms. Injected so the EXPIRED/INVALID split is testable. */
  now?: () => number;
}

/**
 * Thrown when we could not reach the configured identity authority to ask.
 *
 * ── WHY THIS IS NOT A FAILURE REASON ────────────────────────────────────────
 * "The token is bad" and "we could not check the token" are different facts and
 * must not collapse into one. auth-js delivers BOTH through the same
 * `{ error }` channel, so the lazy mapping turns a Supabase blip into INVALID
 * for every request and every native client dutifully signs its user out —
 * a fleet-wide forced sign-out caused by someone else's outage. Callers should
 * map this to 503 and let the client retry with the token it already has.
 *
 * Carries no token and no part of one, only the cause from the SDK.
 */
export class ActorVerificationUnavailableError extends Error {
  constructor(cause: unknown) {
    super("The identity authority could not verify the bearer token.", {
      cause,
    });
    this.name = "ActorVerificationUnavailableError";
  }
}

/**
 * Resolve the caller's user id from `Authorization: Bearer <jwt>`.
 *
 * Throws {@link ActorVerificationUnavailableError} when Auth is unreachable —
 * see there for why that is not just another failure reason. No thrown message
 * and no returned value ever contains the token.
 */
export async function resolveActor(
  headers: HeaderReader,
  deps: ResolveActorDeps = {},
): Promise<ActorResult> {
  const { verify = verifyBearerWithConfiguredIdentity, now = Date.now } = deps;

  // `Headers.get` is case-insensitive per the Fetch spec, so the lowercase name
  // here matches "Authorization" as sent.
  const parsed = parseBearerToken(headers.get("authorization"));
  if ("reason" in parsed) return { ok: false, reason: parsed.reason };

  const outcome = await verify(parsed.token);

  // The verifier is a replaceable seam and this function is the boundary, so the
  // boundary does not take the seam's word for it: `ok: true` must always carry
  // a real id. A seam that returns verified-with-no-user fails closed here
  // rather than producing `{ ok: true, userId: undefined }` downstream, which is
  // the one shape that would fail OPEN.
  if (outcome.verified && outcome.userId) {
    return { ok: true, userId: outcome.userId };
  }

  return { ok: false, reason: classifyRejectedToken(parsed.token, now()) };
}

// ── Header parsing ──────────────────────────────────────────────────────────

type ParsedBearer =
  | { token: string }
  | { reason: Extract<ActorFailureReason, "MISSING" | "MALFORMED"> };

/**
 * Split `Bearer <token>` into a token, or say why it is not one.
 *
 * Pure and exported so the refusals can be tested without a verifier at all.
 */
export function parseBearerToken(
  raw: string | null | undefined,
): ParsedBearer {
  // typeof, not truthiness: header getters are untyped at runtime and a
  // non-string would otherwise reach `.trim()` or be String()-ed into a
  // credential that was never sent.
  if (typeof raw !== "string") return { reason: "MISSING" };

  const header = raw.trim();
  // An empty header carries no credential, so it is MISSING rather than
  // MALFORMED — the caller sent nothing, they did not send it badly.
  if (header === "") return { reason: "MISSING" };

  const separator = header.search(/\s/);
  const scheme = separator === -1 ? header : header.slice(0, separator);

  // ── WHY CASE-INSENSITIVE, UNLIKE THE CRON ROUTES ──────────────────────────
  // The internal cron routes use `startsWith("Bearer ")`. That is fine there:
  // they talk to our own Netlify functions, which we wrote. Here the callers are
  // native HTTP stacks we do not control, and RFC 7235 §2.1 makes the auth
  // scheme case-insensitive — some clients genuinely emit "bearer". Copying the
  // exact-case check would 401 an entire client platform as MALFORMED, and the
  // bug would look like "auth is broken on Android" rather than like a string
  // comparison.
  if (scheme.toLowerCase() !== "bearer") return { reason: "MALFORMED" };

  const token = separator === -1 ? "" : header.slice(separator + 1).trim();
  if (token === "") return { reason: "MALFORMED" };

  // ── WHY A STRUCTURAL CHECK BEFORE THE NETWORK ─────────────────────────────
  // GoTrue remains the authority on whether a token is GENUINE; this only asks
  // whether the string could be a JWS at all. It is what separates MALFORMED
  // from INVALID honestly — "you sent us a session cookie / an API key / the
  // literal string undefined" is a different bug report from "your token was
  // rejected" — and it keeps obvious junk from becoming a round trip.
  //
  // Structure only, never semantics: nothing here reads a claim, and passing it
  // grants nothing.
  if (!looksLikeJws(token)) return { reason: "MALFORMED" };

  return { token };
}

// Base64url alphabet. Trailing '=' is tolerated even though JWS compact
// serialisation forbids padding: the failure modes are asymmetric. Rejecting a
// padded token that Auth would have accepted breaks every request; accepting one
// Auth will reject costs a single round trip and a truthful INVALID.
const B64URL_SEGMENT = /^[A-Za-z0-9_-]+={0,2}$/;

/** Three non-empty base64url segments — the shape of a signed compact JWS. */
function looksLikeJws(token: string): boolean {
  const segments = token.split(".");
  // Each segment must be non-empty, which also rules out the `alg: "none"`
  // shape (empty signature) before it ever leaves the process.
  return segments.length === 3 && segments.every((s) => B64URL_SEGMENT.test(s));
}

// ── Classifying a rejection ─────────────────────────────────────────────────

/**
 * Split an already-rejected token into EXPIRED vs INVALID.
 *
 * ── WHY WE READ AN UNVERIFIED CLAIM HERE, AND WHY IT IS SAFE ────────────────
 * GoTrue reports an expired token and a forged one through the same `bad_jwt`
 * code, so the error alone cannot tell them apart — yet the distinction is the
 * whole difference between "refresh and retry" and "sign in again", and a native
 * client that cannot tell them apart must treat every blip as a sign-out.
 *
 * So we peek at the token's own `exp`. Three properties make that safe, and all
 * three are load-bearing:
 *   1. It runs ONLY after verification has already failed. It can turn a
 *      rejection into a differently-labelled rejection and nothing else — it can
 *      never produce an identity, and it never selects a user.
 *   2. It is not used to reject. We do not short-circuit on a past `exp` before
 *      calling Auth: our clock could be ahead of GoTrue's, and a skewed local
 *      clock must never refuse a token the Auth server would have honoured.
 *      GoTrue stays the only thing that decides.
 *   3. It cannot throw. Undecodable payload, absent `exp`, non-numeric `exp` —
 *      every one of them lands on INVALID. A throw here would convert a clean
 *      401 into a 500.
 *
 * Consequence worth stating plainly: an attacker can choose the label on their
 * own rejection by writing whatever `exp` they like. That buys them nothing —
 * both labels are a refusal.
 */
export function classifyRejectedToken(
  token: string,
  nowMs: number,
): Extract<ActorFailureReason, "INVALID" | "EXPIRED"> {
  const exp = unverifiedExpiry(token);
  if (exp === null) return "INVALID";
  // `exp` is seconds since the epoch (RFC 7519 §4.1.4); Date.now() is ms.
  return exp * 1000 <= nowMs ? "EXPIRED" : "INVALID";
}

/** The `exp` claim as a finite number, or null if it cannot be read at all. */
function unverifiedExpiry(token: string): number | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const claims: unknown = JSON.parse(decodeBase64Url(payload));
    if (typeof claims !== "object" || claims === null) return null;
    const exp = (claims as { exp?: unknown }).exp;
    return typeof exp === "number" && Number.isFinite(exp) ? exp : null;
  } catch {
    // atob throws on a bad alphabet, JSON.parse throws on non-JSON, and neither
    // is exceptional here — an unreadable payload is simply not evidence of
    // expiry. See property 3 above.
    return null;
  }
}

/**
 * base64url → UTF-8 text.
 *
 * atob/TextDecoder rather than Buffer so the module stays usable on the edge
 * runtime. atob yields one latin1 char per byte, so the bytes are rebuilt before
 * decoding — Supabase access tokens embed user metadata, which is UTF-8, and
 * treating those bytes as text directly can mangle the payload into invalid JSON.
 */
function decodeBase64Url(segment: string): string {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(
    base64.length + ((4 - (base64.length % 4)) % 4),
    "=",
  );
  const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// ── The real verifier ───────────────────────────────────────────────────────

export type BearerIdentityProvider = "supabase" | "identity-platform";
export type BearerIdentityMode = BearerIdentityProvider | "dual";

interface BearerIssuerConfig {
  supabaseUrl?: string;
  identityPlatformProjectId?: string;
}

/**
 * Route a token to one authority during the controlled dual-verification
 * window. The unverified `iss` claim selects which authority gets to inspect
 * the credential; it never establishes identity. The selected authority still
 * verifies the signature, audience, issuer, expiry, tenant and user state.
 *
 * Unknown issuers fail closed instead of being tried against both systems. A
 * sequential fallback would turn an outage at the intended authority into a
 * misleading rejection from the other one, and could also double the auth
 * traffic during an incident.
 */
export function selectBearerIdentityProvider(
  token: string,
  config: BearerIssuerConfig,
): BearerIdentityProvider | null {
  const issuer = unverifiedStringClaim(token, "iss");
  if (!issuer) return null;

  const supabaseUrl = config.supabaseUrl?.replace(/\/+$/, "");
  if (supabaseUrl && issuer === `${supabaseUrl}/auth/v1`) return "supabase";

  const projectId = config.identityPlatformProjectId?.trim();
  if (
    projectId &&
    issuer === `https://securetoken.google.com/${projectId}`
  ) {
    return "identity-platform";
  }

  return null;
}

function unverifiedStringClaim(token: string, claim: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const claims: unknown = JSON.parse(decodeBase64Url(payload));
    if (typeof claims !== "object" || claims === null) return null;
    const value = (claims as Record<string, unknown>)[claim];
    return typeof value === "string" && value !== "" ? value : null;
  } catch {
    return null;
  }
}

function bearerIdentityMode(): BearerIdentityMode {
  const raw = process.env.ACCQUI_BEARER_IDENTITY_MODE?.trim() || "supabase";
  if (raw === "supabase" || raw === "identity-platform" || raw === "dual") {
    return raw;
  }
  throw new ActorVerificationUnavailableError(
    new Error("ACCQUI_BEARER_IDENTITY_MODE is invalid"),
  );
}

/**
 * Default-off identity strangler for bearer API traffic.
 *
 * `supabase` remains the default, so merely deploying this code cannot move a
 * caller. `dual` accepts either known issuer without sharing credentials or
 * falling back between authorities. `identity-platform` is the final state.
 */
export async function verifyBearerWithConfiguredIdentity(
  token: string,
): Promise<VerifyOutcome> {
  const mode = bearerIdentityMode();
  if (mode === "supabase") return verifyBearerWithSupabase(token);
  if (mode === "identity-platform") {
    return verifyBearerWithIdentityPlatform(token);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const identityPlatformProjectId =
    process.env.ACCQUI_IDENTITY_PLATFORM_PROJECT_ID ??
    process.env.GOOGLE_CLOUD_PROJECT;
  if (!supabaseUrl || !identityPlatformProjectId) {
    throw new ActorVerificationUnavailableError(
      new Error("Dual identity verification is not fully configured"),
    );
  }

  const provider = selectBearerIdentityProvider(token, {
    supabaseUrl,
    identityPlatformProjectId,
  });
  if (provider === "supabase") return verifyBearerWithSupabase(token);
  if (provider === "identity-platform") {
    return verifyBearerWithIdentityPlatform(token);
  }
  return { verified: false };
}

const IDENTITY_PLATFORM_TOKEN_VERDICTS = new Set([
  "auth/argument-error",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/invalid-id-token",
  "auth/mismatching-tenant-id",
  "auth/missing-issuer",
  "auth/user-disabled",
  "auth/user-not-found",
]);

/** Token/user rejection, as distinct from IAM, quota or service failure. */
export function isIdentityPlatformTokenVerdict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && IDENTITY_PLATFORM_TOKEN_VERDICTS.has(code);
}

const IDENTITY_PLATFORM_APP_NAME = "accqui-identity-platform";

function identityPlatformApp(projectId: string): App {
  const existing = getApps().find((app) => app.name === IDENTITY_PLATFORM_APP_NAME);
  if (existing) {
    if (existing.options.projectId !== projectId) {
      throw new Error("Identity Platform app was initialised for another project");
    }
    return existing;
  }

  return initializeApp(
    { credential: applicationDefault(), projectId },
    IDENTITY_PLATFORM_APP_NAME,
  );
}

/**
 * Verify a tenant-bound Identity Platform ID token using Cloud Run ADC.
 * Revocation checking is intentional: a disabled or explicitly signed-out
 * account is a credential verdict, while IAM/quota/network failures remain a
 * retryable 503 through ActorVerificationUnavailableError.
 */
export async function verifyBearerWithIdentityPlatform(
  token: string,
): Promise<VerifyOutcome> {
  const projectId = (
    process.env.ACCQUI_IDENTITY_PLATFORM_PROJECT_ID ??
    process.env.GOOGLE_CLOUD_PROJECT ??
    ""
  ).trim();
  const tenantId = (process.env.ACCQUI_IDENTITY_PLATFORM_TENANT_ID ?? "").trim();
  if (!projectId || !tenantId) {
    throw new ActorVerificationUnavailableError(
      new Error("Identity Platform project or tenant is not configured"),
    );
  }

  try {
    const tenantAuth = getAuth(identityPlatformApp(projectId))
      .tenantManager()
      .authForTenant(tenantId);
    const decoded = await tenantAuth.verifyIdToken(token, true);
    const userId = decoded.uid;
    if (typeof userId !== "string" || userId === "") {
      return { verified: false };
    }
    return { verified: true, userId };
  } catch (error) {
    if (isIdentityPlatformTokenVerdict(error)) return { verified: false };
    throw new ActorVerificationUnavailableError(error);
  }
}

/**
 * The ONLY statuses on which Auth is telling us something about the TOKEN.
 * 401 rejected the JWT, 403 and 404 rejected the user behind it.
 */
const TOKEN_VERDICT_STATUSES = new Set([401, 403, 404]);

/**
 * Is this error a verdict on the credential, or is Auth talking about itself?
 *
 * ── WHY AN ALLOWLIST, AND WHY NOT `isAuthRetryableFetchError` ───────────────
 * The obvious guard is "if the SDK calls it retryable, it's an outage; else the
 * token is bad". Measured, that guard is wrong on the two statuses most likely
 * to actually happen. auth-js only wraps a failure as `AuthRetryableFetchError`
 * for a transport error or a status in its own hard-coded list — read from
 * @supabase/auth-js/dist/module/lib/fetch.js:
 *
 *   NETWORK_ERROR_CODES = [502, 503, 504, 520, 521, 522, 523, 524, 530]
 *
 * A plain 500 is NOT in that list, and neither is 429. So a GoTrue internal
 * error, or the rate limit Supabase applies to auth endpoints, arrives as an
 * ordinary `AuthApiError` — indistinguishable from a rejected token to that
 * guard. The result would be: Supabase rate-limits us for sixty seconds, every
 * request in the window answers 401, and every native client signs its user
 * out. A rate limit must never be able to log the fleet out.
 *
 * So the rule is inverted. Only an enumerated verdict status is a verdict;
 * everything else — 429, 500, an unlisted 5xx, status 0 from a dead socket, an
 * unparseable response with no status at all, and any status neither we nor the
 * SDK anticipated — means we did not get an answer.
 *
 * Failing the wrong way here is cheap and failing the right way is not: an
 * unknown status misread as "unavailable" costs a retry against a token that
 * happened to be bad, and it can never admit anyone, because a request without
 * a confirmed identity is refused either way.
 */
export function isTokenVerdict(error: { status?: number | undefined }): boolean {
  return (
    typeof error.status === "number" && TOKEN_VERDICT_STATUSES.has(error.status)
  );
}

/**
 * Ask Supabase Auth to verify the token and name its owner.
 *
 * Everything is built inside the call — the env reads included. At module scope
 * a missing env var would throw at IMPORT time, taking down every consumer of
 * this file (and every test that injects its own verifier and never needs it).
 *
 * No `Database` generic: this client exists to call `auth.getUser` and is never
 * returned or used for data. Typing it as a data client would invite exactly
 * that.
 */
export async function verifyBearerWithSupabase(
  token: string,
): Promise<VerifyOutcome> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set");
  if (!key) throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set");

  const supabase = createClient(url, key, {
    auth: {
      // Nothing about this client is a session. Persisting one would write a
      // caller's identity into shared process storage; refreshing one would
      // start a timer that outlives the request in a warm container.
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { data, error } = await supabase.auth.getUser(token);

  if (error) {
    // Nothing is logged, here or below. The message from Auth is unhelpfully
    // generic and the only thing at hand that ISN'T generic is the credential.
    if (isTokenVerdict(error)) return { verified: false };
    throw new ActorVerificationUnavailableError(error);
  }

  // Belt and braces: `{ error: null, user: null }` is not a shape auth-js is
  // meant to produce, and treating it as success would authenticate a request
  // as nobody.
  const userId = data?.user?.id;
  if (typeof userId !== "string" || userId === "") return { verified: false };

  return { verified: true, userId };
}
