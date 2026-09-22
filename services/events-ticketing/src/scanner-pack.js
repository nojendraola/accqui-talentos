// Offline scanner packs: the signed ticket list a scanning device installs
// while online and admits from while offline.
//
// Design: docs/architecture/events-scanner-verification-core.md ("Pack format").
// Operating rules: docs/architecture/events-scanner-operating-policies.md.
//
// ── WHAT THIS IS ────────────────────────────────────────────────────────────
// The FORMAT, its canonical bytes, a signer and a verifier. Library only:
// there is no endpoint, nothing decides WHEN a pack may be prepared, and no
// validity period is chosen here. The sales cutoff, checkout window and pack
// freshness/expiry values are NOT APPROVED; whoever builds a pack passes the
// times in, and the verifier enforces only what the pack itself states.
//
// ── THE RULES THIS FILE HOLDS ───────────────────────────────────────────────
// 1. ONE ENCODING. The signature covers a pipe-separated ASCII header that
//    includes the SHA-256 of a newline-separated ticket list in ticket-id
//    order. The document must already be in that order, with no duplicates and
//    no unknown fields, so there is nothing to canonicalise and nothing to
//    "fix up" before verifying.
// 2. DOMAIN SEPARATION. Headers start "ACQP1|", credentials "ACQT1|", so a
//    ticket signature can never stand in for a pack signature or vice versa,
//    even though both use the same registered key.
// 3. BOUND TO ONE DEVICE AND ONE AUTHORITY EPOCH. A pack names the scanner it
//    was prepared for. This does not make copying impossible (browser storage
//    can be cloned); it makes a pack installed on the wrong device refuse.
// 4. TICKET STATES ARE ONLY WHAT THE SERVER RECORDED WHEN THE PACK WAS MADE:
//    ADMISSIBLE, or ADMITTED (an admission already synchronised). A ticket
//    absent from the list is not admissible on this pack. There is no refund
//    or cancellation state: that is not a feature.

import { createHash, createPublicKey, verify } from "node:crypto";
import { TRUST_DOMAINS } from "./ticket-credentials.js";

export const PACK_FORMAT = "ACQP1";
export const PACK_TICKET_STATES = Object.freeze(["ADMISSIBLE", "ADMITTED"]);

const DOMAIN_BY_CODE = Object.freeze(Object.fromEntries(
  Object.entries(TRUST_DOMAINS).map(([domain, code]) => [code, domain])));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEY_ID = /^(dev|prd)-[0-9a-f]{16}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const MAX_INT = 2_147_483_647;
const MAX_TICKETS = 1_000_000;
const FIELDS = Object.freeze(["format", "trustDomain", "keyId", "eventId", "scannerId", "packVersion",
  "authorityEpoch", "preparedAt", "validFrom", "validUntil", "ticketCount", "ticketsSha256", "tickets", "signature"]);

const isTimestamp = (v) => typeof v === "string" && TIMESTAMP.test(v) && !Number.isNaN(Date.parse(v))
  && new Date(v).toISOString() === v;
const isCounter = (v) => Number.isInteger(v) && v >= 1 && v <= MAX_INT;

/** The ticket list bytes that `ticketsSha256` covers. Throws on a list that is
 *  not already canonical (sorted by ticket id, unique, known states). */
export function ticketListBytes(tickets) {
  if (!Array.isArray(tickets) || tickets.length > MAX_TICKETS) throw new Error("tickets must be an array");
  let previous = "";
  const lines = tickets.map((t) => {
    if (typeof t !== "object" || t === null || Object.keys(t).length !== 2
        || typeof t.ticketId !== "string" || !UUID.test(t.ticketId) || !PACK_TICKET_STATES.includes(t.state)) {
      throw new Error("malformed ticket entry");
    }
    if (t.ticketId <= previous) throw new Error("tickets must be sorted by ticket id with no duplicates");
    previous = t.ticketId;
    return `${t.ticketId}|${t.state}`;
  });
  return Buffer.from(lines.join("\n"), "utf8");
}

/** The exact header bytes the signature covers. */
export function packSigningInput(h) {
  return Buffer.from([PACK_FORMAT, TRUST_DOMAINS[h.trustDomain], h.keyId, h.eventId, h.scannerId,
    String(h.packVersion), String(h.authorityEpoch), h.preparedAt, h.validFrom, h.validUntil,
    String(h.ticketCount), h.ticketsSha256].join("|"), "utf8");
}

/** Structural checks shared by build and verify. Returns a reason or null. */
function structuralProblem(d) {
  if (!TRUST_DOMAINS[d.trustDomain]) return "malformed";
  if (typeof d.keyId !== "string" || !KEY_ID.test(d.keyId)) return "malformed";
  if (typeof d.eventId !== "string" || !UUID.test(d.eventId)) return "malformed";
  if (typeof d.scannerId !== "string" || !UUID.test(d.scannerId)) return "malformed";
  if (!isCounter(d.packVersion) || !isCounter(d.authorityEpoch)) return "malformed";
  if (!isTimestamp(d.preparedAt) || !isTimestamp(d.validFrom) || !isTimestamp(d.validUntil)) return "malformed";
  if (Date.parse(d.validFrom) >= Date.parse(d.validUntil) || Date.parse(d.preparedAt) >= Date.parse(d.validUntil)) {
    return "invalid_window";
  }
  return null;
}

/**
 * Build and sign a pack. `signer` is a ticket signer (createTicketSigner).
 * The caller supplies every time; nothing here picks a policy value.
 */
export function buildPack(signer, { eventId, scannerId, packVersion, authorityEpoch, preparedAt, validFrom, validUntil, tickets }) {
  const sorted = [...tickets].sort((a, b) => (a.ticketId < b.ticketId ? -1 : a.ticketId > b.ticketId ? 1 : 0))
    .map((t) => ({ ticketId: t.ticketId, state: t.state }));
  const bytes = ticketListBytes(sorted);
  const header = {
    format: PACK_FORMAT, trustDomain: signer.trustDomain, keyId: signer.keyId, eventId, scannerId,
    packVersion, authorityEpoch, preparedAt, validFrom, validUntil,
    ticketCount: sorted.length, ticketsSha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const problem = structuralProblem(header);
  if (problem) throw new Error(`cannot build pack: ${problem}`);
  return { ...header, tickets: sorted, signature: signer.signPackHeader(packSigningInput(header)) };
}

/**
 * Verify a pack document. Order: shape → trust domain → key in that domain →
 * ticket list matches its count and hash → signature → intended scanner.
 * Never throws for a bad pack.
 *
 * `keys` maps key id -> { trustDomain, publicJwk }.
 */
export function verifyPack(document, { trustDomain, keys, scannerId }) {
  if (typeof document !== "object" || document === null || Array.isArray(document)) return { ok: false, reason: "malformed" };
  const names = Object.keys(document);
  if (names.length !== FIELDS.length || !FIELDS.every((f) => names.includes(f))) return { ok: false, reason: "malformed" };
  if (document.format !== PACK_FORMAT) return { ok: false, reason: "malformed" };
  const problem = structuralProblem(document);
  if (problem) return { ok: false, reason: problem };
  if (!Number.isInteger(document.ticketCount) || document.ticketCount < 0
      || typeof document.ticketsSha256 !== "string" || !SHA256_HEX.test(document.ticketsSha256)
      || typeof document.signature !== "string" || !SIGNATURE.test(document.signature)) {
    return { ok: false, reason: "malformed" };
  }
  let bytes;
  try {
    bytes = ticketListBytes(document.tickets);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (document.trustDomain !== trustDomain) return { ok: false, reason: "untrusted_trust_domain" };
  const entry = keys instanceof Map ? keys.get(document.keyId) : keys?.[document.keyId];
  if (!entry || entry.trustDomain !== trustDomain) return { ok: false, reason: "unknown_key" };
  if (document.tickets.length !== document.ticketCount
      || createHash("sha256").update(bytes).digest("hex") !== document.ticketsSha256) {
    return { ok: false, reason: "ticket_list_mismatch" };
  }
  let publicKey;
  try {
    publicKey = createPublicKey({ key: entry.publicJwk, format: "jwk" });
  } catch {
    return { ok: false, reason: "unknown_key" };
  }
  const valid = verify("sha256", packSigningInput(document),
    { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(document.signature, "base64url"));
  if (!valid) return { ok: false, reason: "bad_signature" };
  if (document.scannerId !== scannerId) return { ok: false, reason: "wrong_scanner" };
  return {
    ok: true,
    pack: {
      trustDomain: DOMAIN_BY_CODE[TRUST_DOMAINS[document.trustDomain]], keyId: document.keyId,
      eventId: document.eventId, scannerId: document.scannerId, packVersion: document.packVersion,
      authorityEpoch: document.authorityEpoch, preparedAt: document.preparedAt,
      validFrom: document.validFrom, validUntil: document.validUntil,
      tickets: new Map(document.tickets.map((t) => [t.ticketId, t.state])),
    },
  };
}
