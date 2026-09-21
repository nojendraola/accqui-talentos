// Ticket credentials: what goes inside the QR code, how it is signed, and how
// it is checked.
//
// Design: docs/architecture/events-tickets.md §3.
//
//   ACQT1.<TD>.<keyId>.<ticketId>.<eventId>.<signature>
//
// ── THE RULES THIS FILE EXISTS TO HOLD ──────────────────────────────────────
//
// 1. THE PRIVATE KEY NEVER LEAVES THIS PROCESS. The signer closes over a
//    KeyObject and exposes a sign function and the PUBLIC key. There is no
//    accessor for the private half, and nothing here serialises it.
//
// 2. A TRUST DOMAIN IS PART OF WHAT IS SIGNED, AND CHECKED FIRST. A verifier
//    configured for PRODUCTION refuses a DEV credential before looking up any
//    key, so a future production scanner cannot be talked into trusting a
//    development key by registering one.
//
// 3. THE DEVELOPMENT SIGNER CANNOT EXIST IN PRODUCTION. `resolveTicketSigner`
//    returns null when NODE_ENV=production, whatever else is set.
//
// 4. A VALID SIGNATURE IS NOT ADMISSION. This decides only that Accqui issued
//    this credential for this event. Whether the ticket may enter is the
//    scanner's decision, which does not exist yet.

import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { readFileSync } from "node:fs";

export const CREDENTIAL_VERSION = "ACQT1";

/** Trust domains and the code each one carries inside a credential. PRODUCTION
 *  is produced only by a production deployment that asks for it explicitly
 *  (resolveTicketSigner); every other signer produces DEVELOPMENT. */
export const TRUST_DOMAINS = Object.freeze({
  DEVELOPMENT: "DEV",
  PRODUCTION: "PRD",
});
const DOMAIN_BY_CODE = Object.freeze(Object.fromEntries(
  Object.entries(TRUST_DOMAINS).map(([domain, code]) => [code, domain])));

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const CREDENTIAL = new RegExp(
  `^${CREDENTIAL_VERSION}\\.(DEV|PRD)\\.((?:dev|prd)-[0-9a-f]{16})\\.(${UUID})\\.(${UUID})\\.([A-Za-z0-9_-]{86})$`);

export class TicketCredentialError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "TicketCredentialError";
    this.code = code;
  }
}

/** The exact bytes a signature covers. Pipe-separated ASCII, not JSON, so
 *  there is exactly one encoding and nothing to canonicalise. */
export function signingInput({ trustDomain, keyId, ticketId, eventId }) {
  const code = TRUST_DOMAINS[trustDomain];
  if (!code) throw new TicketCredentialError(`Unknown trust domain ${trustDomain}`, "unknown_trust_domain");
  return Buffer.from([CREDENTIAL_VERSION, code, keyId, ticketId, eventId].join("|"), "utf8");
}

/** `dev-` + the first 16 hex characters of SHA-256 over the SPKI DER. Derived
 *  from the key, so a key id cannot silently point at a different key. */
export function keyIdFor(publicKey, trustDomain = "DEVELOPMENT") {
  const der = publicKey.export({ type: "spki", format: "der" });
  const prefix = trustDomain === "PRODUCTION" ? "prd" : "dev";
  return `${prefix}-${createHash("sha256").update(der).digest("hex").slice(0, 16)}`;
}

function assertP256(key) {
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new TicketCredentialError("Ticket signing keys must be ECDSA P-256", "unsupported_key");
  }
}

/** Build a signer around a private key. The returned object has no property
 *  that yields the private key. */
export function createTicketSigner(privateKey, { trustDomain = "DEVELOPMENT", kind = "development" } = {}) {
  const key = typeof privateKey === "string" || Buffer.isBuffer(privateKey)
    ? createPrivateKey(privateKey) : privateKey;
  if (key.type !== "private") throw new TicketCredentialError("A private key is required", "unsupported_key");
  assertP256(key);
  const publicKey = createPublicKey(key);
  const keyId = keyIdFor(publicKey, trustDomain);
  const jwk = publicKey.export({ format: "jwk" });
  const publicJwk = Object.freeze({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });

  return Object.freeze({
    kind,
    trustDomain,
    keyId,
    algorithm: "ES256",
    publicJwk,
    sign({ ticketId, eventId }) {
      const input = signingInput({ trustDomain, keyId, ticketId, eventId });
      const signature = sign("sha256", input, { key, dsaEncoding: "ieee-p1363" });
      return [CREDENTIAL_VERSION, TRUST_DOMAINS[trustDomain], keyId, ticketId, eventId,
        signature.toString("base64url")].join(".");
    },
    // Signs the header of an offline scanner pack (src/scanner-pack.js). The
    // input must already be a pack header: this is not a general-purpose
    // signing oracle, so it can never be made to sign ticket credential bytes
    // (which start with "ACQT1|").
    signPackHeader(input) {
      if (!Buffer.isBuffer(input) || !input.subarray(0, 6).equals(Buffer.from("ACQP1|"))) {
        throw new TicketCredentialError("Only scanner pack headers can be signed here", "not_a_pack_header");
      }
      return sign("sha256", input, { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
    },
  });
}

/** Strict parse. Anything off-pattern is malformed, never "best effort". */
export function parseCredential(text) {
  if (typeof text !== "string" || text.length > 256) return null;
  const match = CREDENTIAL.exec(text);
  if (!match) return null;
  const [, code, keyId, ticketId, eventId, signature] = match;
  return { trustDomain: DOMAIN_BY_CODE[code], keyId, ticketId, eventId, signature };
}

/**
 * Verify a credential.
 *
 * `keys` maps key id -> { trustDomain, publicJwk }. The order of checks is the
 * design: parse, TRUST DOMAIN, key in that domain, signature, event.
 *
 * Returns { ok: true, ... } or { ok: false, reason }. It never throws for a bad
 * credential: a bad credential is an ordinary answer, not a fault.
 */
export function verifyCredential(text, { trustDomain, keys, expectedEventId }) {
  const parsed = parseCredential(text);
  if (!parsed) return { ok: false, reason: "malformed" };
  if (parsed.trustDomain !== trustDomain) {
    return { ok: false, reason: "untrusted_trust_domain", trustDomain: parsed.trustDomain };
  }
  const entry = keys instanceof Map ? keys.get(parsed.keyId) : keys?.[parsed.keyId];
  if (!entry || entry.trustDomain !== trustDomain) return { ok: false, reason: "unknown_key" };

  let publicKey;
  try {
    publicKey = createPublicKey({ key: entry.publicJwk, format: "jwk" });
    assertP256(publicKey);
  } catch {
    return { ok: false, reason: "unknown_key" };
  }
  const signature = Buffer.from(parsed.signature, "base64url");
  if (signature.length !== 64) return { ok: false, reason: "malformed" };
  const valid = verify("sha256", signingInput(parsed), { key: publicKey, dsaEncoding: "ieee-p1363" }, signature);
  if (!valid) return { ok: false, reason: "bad_signature" };

  if (expectedEventId !== undefined && parsed.eventId !== String(expectedEventId).toLowerCase()) {
    return { ok: false, reason: "wrong_event", ticketId: parsed.ticketId, eventId: parsed.eventId };
  }
  return { ok: true, trustDomain: parsed.trustDomain, keyId: parsed.keyId,
    ticketId: parsed.ticketId, eventId: parsed.eventId };
}

/**
 * The development signer, or null.
 *
 *   production                                   -> null, ALWAYS
 *   EVENTS_DEV_TICKET_ISSUANCE !== "true"        -> null
 *   flag set, key file missing or not P-256      -> throws, so the process
 *                                                   fails loudly at startup
 *                                                   instead of never issuing
 */
export function resolveTicketSigner(env = process.env, { readFile = readFileSync } = {}) {
  // ── HOSTED STAGING ────────────────────────────────────────────────────────
  // A hosted deployment is NODE_ENV=production — a production BUILD, not the
  // production SITE — so the development branch below is correctly closed to
  // it, and without this it could never issue a ticket at all.
  //
  // The key arrives as a PEM in the environment, from Secret Manager, and is
  // never written to disk here. It is a DEDICATED staging key: not the local
  // development key, and not a production one.
  //
  // The trust domain stays DEVELOPMENT, deliberately. It is the only domain
  // this system may produce, PRODUCTION exists so a future production verifier
  // can refuse everything else, and a staging ticket must fall on the refused
  // side of that line. The QR format and algorithm are therefore unchanged —
  // same `ACQT1.DEV.<keyid>.<ticket>.<event>.<sig>`, same P-256 — and what
  // makes these tickets distinct is the KEY, which no other environment holds.
  //
  // `kind` is "staging" so the startup line and `issuerKind` say plainly which
  // issuer answered, rather than implying a developer's laptop key.
  //
  // ── THE PRODUCTION SITE ───────────────────────────────────────────────────
  // EVENTS_TICKET_TRUST_DOMAIN=PRODUCTION (exact) selects the PRODUCTION domain
  // for the same hosted signer: `ACQT1.PRD.prd-<keyid>…`, which only a
  // production-built scanner accepts, and which a staging scanner refuses. It
  // is refused outside NODE_ENV=production, and it needs its own key: a
  // production key is a different secret from the staging one, so no single
  // key can sign for both sides of the line. Unset keeps staging exactly as it
  // was. Any other value is a typo, and a typo here must not issue tickets.
  const hostedKey = env.EVENTS_TICKET_SIGNING_KEY?.trim();
  const requestedDomain = env.EVENTS_TICKET_TRUST_DOMAIN;
  if (requestedDomain !== undefined && requestedDomain !== "" && requestedDomain !== "DEVELOPMENT"
      && requestedDomain !== "PRODUCTION") {
    throw new TicketCredentialError(
      "EVENTS_TICKET_TRUST_DOMAIN must be exactly PRODUCTION or DEVELOPMENT.", "unknown_trust_domain");
  }
  if (env.EVENTS_TICKET_ISSUANCE === "true") {
    if (!hostedKey) {
      throw new TicketCredentialError(
        "EVENTS_TICKET_ISSUANCE is on but EVENTS_TICKET_SIGNING_KEY is not set.",
        "signing_key_missing");
    }
    if (requestedDomain === "PRODUCTION") {
      if (env.NODE_ENV !== "production") {
        throw new TicketCredentialError(
          "PRODUCTION tickets can only be issued by a NODE_ENV=production deployment.",
          "production_domain_refused");
      }
      return createTicketSigner(hostedKey, { trustDomain: "PRODUCTION", kind: "production" });
    }
    return createTicketSigner(hostedKey, { trustDomain: "DEVELOPMENT", kind: "staging" });
  }
  if (requestedDomain === "PRODUCTION") {
    throw new TicketCredentialError(
      "EVENTS_TICKET_TRUST_DOMAIN=PRODUCTION is set but EVENTS_TICKET_ISSUANCE is not \"true\".",
      "signing_key_not_enabled");
  }
  // A key present without the flag is a misconfiguration, not an invitation.
  if (hostedKey) {
    throw new TicketCredentialError(
      "EVENTS_TICKET_SIGNING_KEY is set but EVENTS_TICKET_ISSUANCE is not \"true\".",
      "signing_key_not_enabled");
  }

  if (env.NODE_ENV === "production") return null;
  if (env.EVENTS_DEV_TICKET_ISSUANCE !== "true") return null;
  const path = env.EVENTS_DEV_TICKET_SIGNING_KEY_FILE?.trim();
  if (!path) {
    throw new TicketCredentialError(
      "EVENTS_DEV_TICKET_ISSUANCE is on but EVENTS_DEV_TICKET_SIGNING_KEY_FILE is not set. "
      + "Create a development key with local/bin/04-ticket-key.sh.", "signing_key_missing");
  }
  let pem;
  try {
    pem = readFile(path, "utf8");
  } catch {
    throw new TicketCredentialError(
      "The development ticket signing key file could not be read", "signing_key_missing");
  }
  return createTicketSigner(pem, { trustDomain: "DEVELOPMENT", kind: "development" });
}
