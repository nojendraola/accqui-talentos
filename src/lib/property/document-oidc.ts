// Inbound Google OIDC verification for the document scanner callback. SERVER-ONLY.
//
// There is no inbound OIDC verification anywhere else in this codebase and `jose`
// is not a dependency, so this is implemented directly on node:crypto: fetch
// Google's public JWKS, verify the RS256 signature, and check issuer, audience,
// expiry AND the calling service-account principal. It is DARK until BOTH an
// expected audience and an expected principal are configured — audience alone
// only proves some Google identity targeted our URL, so without the principal
// verification fails closed (UNCONFIGURED).

import "server-only";

import { createPublicKey, createVerify, timingSafeEqual } from "node:crypto";

export const DOCUMENT_SCAN_CALLBACK_AUDIENCE_ENV = "PROPERTY_DOCUMENTS_SCAN_CALLBACK_AUDIENCE";
export const DOCUMENT_SCANNER_PRINCIPAL_ENV = "PROPERTY_DOCUMENTS_SCANNER_PRINCIPAL_EMAIL";

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const CLOCK_SKEW_SECONDS = 60;

export interface GoogleOidcClaims {
  iss: string;
  aud: string;
  sub: string;
  exp: number;
  iat: number;
  email?: string;
  email_verified?: boolean;
}

export type OidcVerifyReason =
  | "UNCONFIGURED"
  | "MALFORMED"
  | "UNKNOWN_KEY"
  | "BAD_SIGNATURE"
  | "WRONG_ISSUER"
  | "WRONG_AUDIENCE"
  | "EXPIRED"
  | "UNTRUSTED_PRINCIPAL";

export type OidcVerifyResult =
  | { ok: true; claims: GoogleOidcClaims }
  | { ok: false; reason: OidcVerifyReason };

/** A JWK as Google publishes it (RSA public key). */
export interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
  use?: string;
}

export interface OidcVerifyDeps {
  /** Returns Google's current signing keys. Injected so tests need no network. */
  fetchJwks?: () => Promise<Jwk[]>;
  now?: () => Date;
  env?: Record<string, string | undefined>;
}

function b64urlToBuffer(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

function decodeSegment(segment: string): unknown {
  return JSON.parse(b64urlToBuffer(segment).toString("utf8"));
}

// A small in-process JWKS cache. Google rotates keys slowly and serves cache
// headers; a short TTL keeps us from fetching per callback without pinning a
// rotated-out key for long.
let jwksCache: { keys: Jwk[]; fetchedAtMs: number } | null = null;
const JWKS_TTL_MS = 60 * 60 * 1000;

async function defaultFetchJwks(nowMs: number): Promise<Jwk[]> {
  if (jwksCache && nowMs - jwksCache.fetchedAtMs < JWKS_TTL_MS) return jwksCache.keys;
  const res = await fetch(GOOGLE_JWKS_URL);
  if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = body.keys ?? [];
  jwksCache = { keys, fetchedAtMs: nowMs };
  return keys;
}

/**
 * Verify a Google-signed OIDC ID token presented by the scanner.
 *
 * Fails closed at every step. Unknown-key / bad-signature / wrong-issuer /
 * wrong-audience / expired / untrusted-principal are all distinct reasons for
 * logging, but the CALLER must collapse them to one identical 401 so the endpoint
 * is not an oracle.
 */
export async function verifyGoogleOidcToken(
  token: string | null | undefined,
  deps: OidcVerifyDeps = {},
): Promise<OidcVerifyResult> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => new Date());
  const nowSeconds = Math.floor(now().getTime() / 1000);

  // Audience alone only proves SOME Google identity targeted our URL (the aud is
  // caller-chosen). Require BOTH the audience AND the expected scanner principal,
  // so the callback stays dark until we can bind the token to the scanner's
  // service account — never merely to "a valid Google token for our audience".
  const expectedAudience = env[DOCUMENT_SCAN_CALLBACK_AUDIENCE_ENV];
  const expectedPrincipal = env[DOCUMENT_SCANNER_PRINCIPAL_ENV];
  if (!expectedAudience || !expectedPrincipal) return { ok: false, reason: "UNCONFIGURED" };

  if (!token || typeof token !== "string") return { ok: false, reason: "MALFORMED" };
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "MALFORMED" };
  const [headerB64, payloadB64, signatureB64] = parts;

  let header: { alg?: string; kid?: string };
  let claims: GoogleOidcClaims;
  try {
    header = decodeSegment(headerB64) as { alg?: string; kid?: string };
    claims = decodeSegment(payloadB64) as GoogleOidcClaims;
  } catch {
    return { ok: false, reason: "MALFORMED" };
  }
  if (header.alg !== "RS256" || !header.kid) return { ok: false, reason: "MALFORMED" };

  let keys: Jwk[];
  try {
    keys = deps.fetchJwks
      ? await deps.fetchJwks()
      : await defaultFetchJwks(now().getTime());
  } catch {
    // Cannot reach Google's keys → cannot verify → fail closed (not an accept).
    return { ok: false, reason: "UNKNOWN_KEY" };
  }
  const jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
  if (!jwk) return { ok: false, reason: "UNKNOWN_KEY" };

  // RS256 signature over `${header}.${payload}`.
  let signatureValid = false;
  try {
    const key = createPublicKey({ key: jwk as unknown as import("crypto").JsonWebKey, format: "jwk" });
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    signatureValid = verifier.verify(key, b64urlToBuffer(signatureB64));
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) return { ok: false, reason: "BAD_SIGNATURE" };

  // Claims — checked only AFTER the signature, so an attacker cannot steer the
  // path with unsigned claim values.
  if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.has(claims.iss)) {
    return { ok: false, reason: "WRONG_ISSUER" };
  }
  if (typeof claims.aud !== "string" || !audienceMatches(claims.aud, expectedAudience)) {
    return { ok: false, reason: "WRONG_AUDIENCE" };
  }
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_SECONDS < nowSeconds) {
    return { ok: false, reason: "EXPIRED" };
  }

  // Principal is guaranteed set (checked above). The token must carry the exact,
  // verified scanner service-account email — a valid-audience token from any other
  // Google identity is refused.
  if (claims.email !== expectedPrincipal || claims.email_verified !== true) {
    return { ok: false, reason: "UNTRUSTED_PRINCIPAL" };
  }

  return { ok: true, claims };
}

function audienceMatches(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
