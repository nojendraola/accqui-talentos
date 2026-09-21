// Offline ticket credential verification for the future Accqui scanner.
//
// ── WHAT THIS IS ────────────────────────────────────────────────────────────
// The cryptographic core a scanner needs with no network: given public
// verification keys obtained earlier and a scanned QR payload, decide whether
// Accqui issued this credential, for this event, in the trust domain the scanner
// was built for. Web Crypto only (crypto.subtle), no Node APIs, so it runs in a
// browser, an installed PWA or Node 20+.
//
// ── WHAT THIS IS NOT ────────────────────────────────────────────────────────
// NOT ADMISSION. A valid signature says nothing about whether the ticket was
// still wanted, already used, or on the pack this device may serve. The pack
// (./pack.ts) and the admission decision (./admission.ts) handle those, and
// durable admission storage is not built. Nothing here stores, records or
// remembers a scan.
//
// ── ORDER OF CHECKS (identical to the service, src/ticket-credentials.js) ──
//   strict parse → trust domain → key known IN THAT DOMAIN → signature → event
// A production scanner refuses a development credential at the trust-domain
// step, before it looks at any key. Keys are additionally checked when LOADED:
// public-only, ES256/P-256, and the key id must be derived from the key itself,
// so a key set cannot smuggle a different key under a trusted id.
//
// Test vectors shared with the service signer: services/events-ticketing/test/
// fixtures/credential-vectors.json.

export type TrustDomain = "DEVELOPMENT" | "PRODUCTION";

const DOMAIN_CODE: Record<TrustDomain, string> = { DEVELOPMENT: "DEV", PRODUCTION: "PRD" };
const KEY_PREFIX: Record<TrustDomain, string> = { DEVELOPMENT: "dev", PRODUCTION: "prd" };
const CODE_DOMAIN: Record<string, TrustDomain> = { DEV: "DEVELOPMENT", PRD: "PRODUCTION" };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const CREDENTIAL = new RegExp(
  `^ACQT1\\.(DEV|PRD)\\.((?:dev|prd)-[0-9a-f]{16})\\.(${UUID})\\.(${UUID})\\.([A-Za-z0-9_-]{86})$`);

export interface PublicVerificationKey {
  keyId: string;
  trustDomain: string;
  algorithm: string;
  publicJwk: Record<string, unknown>;
}

export interface TrustedKey {
  keyId: string;
  trustDomain: TrustDomain;
  cryptoKey: CryptoKey;
}

export type KeyRejection =
  | "malformed_key"
  | "unsupported_key"
  | "private_key_material"
  | "wrong_trust_domain"
  | "key_id_mismatch";

export type VerificationResult =
  | { ok: true; trustDomain: TrustDomain; keyId: string; ticketId: string; eventId: string }
  | { ok: false; reason: "malformed" | "untrusted_trust_domain" | "unknown_key" | "bad_signature" | "wrong_event" };

/**
 * The ONE trust domain a scanner build accepts. Never two.
 *
 * A production build is "PRODUCTION" unless the build itself was made for
 * hosted staging. Development builds accept development credentials only when
 * explicitly asked to.
 *
 * `stagingTrustDomain` is NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN, a build-time
 * setting passed only by the hosted staging build. Hosted staging runs a
 * production build (NODE_ENV=production) but signs with a staging-only key in
 * the DEVELOPMENT domain, so without this its own scanner refused its own
 * packs with `untrusted_trust_domain` on a real phone (21 September 2026).
 *
 * It SELECTS the expected domain; it does not widen it. The scanner still
 * trusts exactly one domain, and every signature, key, event, scanner and
 * expiry check runs unchanged against it. A staging-built scanner therefore
 * rejects production credentials, as a production-built one rejects
 * development credentials. Only the exact string "DEVELOPMENT" is honoured;
 * absent, empty or near-miss values leave the default in place.
 */
export function scannerTrustDomain(options: {
  nodeEnv: string | undefined;
  acceptDevelopmentKeys?: boolean;
  stagingTrustDomain?: string | undefined;
}): TrustDomain {
  if (options.stagingTrustDomain === "DEVELOPMENT") return "DEVELOPMENT";
  if (options.nodeEnv === "production") return "PRODUCTION";
  return options.acceptDevelopmentKeys === true ? "DEVELOPMENT" : "PRODUCTION";
}

function subtle(): SubtleCrypto {
  const api = globalThis.crypto?.subtle;
  if (!api) throw new Error("Web Crypto (crypto.subtle) is not available; verification cannot run");
  return api;
}

function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await subtle().digest("SHA-256", data));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Validate ONE public key for a scanner configured for `trustDomain`.
 * Returns the imported key, or why it was refused. Never throws for bad input.
 */
export async function importVerificationKey(
  key: unknown,
  trustDomain: TrustDomain,
): Promise<{ ok: true; key: TrustedKey } | { ok: false; keyId?: string; reason: KeyRejection }> {
  if (typeof key !== "object" || key === null) return { ok: false, reason: "malformed_key" };
  const k = key as Partial<PublicVerificationKey>;
  const keyId = typeof k.keyId === "string" ? k.keyId : undefined;
  if (!keyId || typeof k.trustDomain !== "string" || typeof k.publicJwk !== "object" || k.publicJwk === null) {
    return { ok: false, keyId, reason: "malformed_key" };
  }
  if (k.trustDomain !== trustDomain) return { ok: false, keyId, reason: "wrong_trust_domain" };
  const jwk = k.publicJwk as Record<string, unknown>;
  if ("d" in jwk) return { ok: false, keyId, reason: "private_key_material" };
  if (k.algorithm !== "ES256" || jwk.kty !== "EC" || jwk.crv !== "P-256"
      || typeof jwk.x !== "string" || typeof jwk.y !== "string") {
    return { ok: false, keyId, reason: "unsupported_key" };
  }
  if (!new RegExp(`^${KEY_PREFIX[trustDomain]}-[0-9a-f]{16}$`).test(keyId)) {
    return { ok: false, keyId, reason: "key_id_mismatch" };
  }
  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await subtle().importKey(
      "jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true },
      { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]);
  } catch {
    return { ok: false, keyId, reason: "unsupported_key" };
  }
  // The key id is `<prefix>-` + the first 16 hex characters of SHA-256 over the
  // SPKI DER — the same derivation the service signer uses. A mismatch means the
  // key set pairs a trusted id with some other key.
  const spki = await subtle().exportKey("spki", cryptoKey);
  const derived = `${KEY_PREFIX[trustDomain]}-${(await sha256Hex(spki)).slice(0, 16)}`;
  if (derived !== keyId) return { ok: false, keyId, reason: "key_id_mismatch" };
  return { ok: true, key: { keyId, trustDomain, cryptoKey } };
}

/** Load a key set (e.g. the body of GET /v1/ticket-verification-keys). Keys
 *  that fail any check are excluded and reported, never partially trusted. */
export async function loadTrustedKeys(
  document: unknown,
  trustDomain: TrustDomain,
): Promise<{ keys: Map<string, TrustedKey>; rejected: { keyId?: string; reason: KeyRejection }[] }> {
  const keys = new Map<string, TrustedKey>();
  const rejected: { keyId?: string; reason: KeyRejection }[] = [];
  const list = (document as { keys?: unknown })?.keys;
  if (!Array.isArray(list)) return { keys, rejected: [{ reason: "malformed_key" }] };
  for (const entry of list) {
    const result = await importVerificationKey(entry, trustDomain);
    if (result.ok) keys.set(result.key.keyId, result.key);
    else rejected.push({ keyId: result.keyId, reason: result.reason });
  }
  return { keys, rejected };
}

export function parseCredential(text: unknown):
  { trustDomain: TrustDomain; keyId: string; ticketId: string; eventId: string; signature: string } | null {
  if (typeof text !== "string" || text.length > 256) return null;
  const match = CREDENTIAL.exec(text);
  if (!match) return null;
  const [, code, keyId, ticketId, eventId, signature] = match;
  return { trustDomain: CODE_DOMAIN[code], keyId, ticketId, eventId, signature };
}

/** Verify a scanned credential. Never throws for a bad credential. */
export async function verifyTicketCredential(
  text: unknown,
  options: { trustDomain: TrustDomain; keys: Map<string, TrustedKey>; expectedEventId?: string },
): Promise<VerificationResult> {
  const parsed = parseCredential(text);
  if (!parsed) return { ok: false, reason: "malformed" };
  if (parsed.trustDomain !== options.trustDomain) return { ok: false, reason: "untrusted_trust_domain" };
  const key = options.keys.get(parsed.keyId);
  if (!key || key.trustDomain !== options.trustDomain) return { ok: false, reason: "unknown_key" };

  const signature = base64UrlToBytes(parsed.signature);
  if (signature.length !== 64) return { ok: false, reason: "malformed" };
  const signed = new TextEncoder().encode(
    ["ACQT1", DOMAIN_CODE[parsed.trustDomain], parsed.keyId, parsed.ticketId, parsed.eventId].join("|"));
  const valid = await subtle().verify({ name: "ECDSA", hash: "SHA-256" }, key.cryptoKey, signature, signed);
  if (!valid) return { ok: false, reason: "bad_signature" };

  if (options.expectedEventId !== undefined && parsed.eventId !== options.expectedEventId.toLowerCase()) {
    return { ok: false, reason: "wrong_event" };
  }
  return { ok: true, trustDomain: parsed.trustDomain, keyId: parsed.keyId, ticketId: parsed.ticketId, eventId: parsed.eventId };
}
