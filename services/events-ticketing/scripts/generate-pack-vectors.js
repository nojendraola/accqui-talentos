// Generates cross-implementation test vectors for offline scanner packs.
//
// Signed with the SERVICE's pack builder (src/scanner-pack.js) and signer, using
// keys generated here and THROWN AWAY: only public JWKs and signed test packs are
// written. Consumed by the service's Node verifier (test/scanner-pack.test.js)
// and the browser Web Crypto verifier (tests/unit/events-scanner-pack.test.ts).
//
// The times are arbitrary test values, not a proposal for any sales cutoff,
// checkout window or pack validity period (those are not approved).
//
// Usage: node scripts/generate-pack-vectors.js > test/fixtures/pack-vectors.json

import { createHash, generateKeyPairSync } from "node:crypto";
import { createTicketSigner } from "../src/ticket-credentials.js";
import { buildPack, packSigningInput, ticketListBytes } from "../src/scanner-pack.js";

const pem = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" });
const dev = createTicketSigner(pem(), { trustDomain: "DEVELOPMENT" });
const impostor = createTicketSigner(pem(), { trustDomain: "DEVELOPMENT" });
const prd = createTicketSigner(pem(), { trustDomain: "PRODUCTION", kind: "test-only-production-shaped" });
const keySet = (signer) => ({ keyId: signer.keyId, trustDomain: signer.trustDomain, algorithm: "ES256", publicJwk: signer.publicJwk });

const eventId = "8a5cd5c0-d580-4f8c-8ab1-5fdda8d73f3a";
const scannerId = "3b0f8a51-6c2d-4e7f-9a1b-2c3d4e5f6a7b";
const otherScanner = "00000000-0000-4000-8000-000000000001";
const tickets = [
  { ticketId: "6f1c2b9e-3d4a-4b5c-8d6e-7f8091a2b3c4", state: "ADMISSIBLE" },
  { ticketId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", state: "ADMITTED" },
  { ticketId: "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b", state: "ADMISSIBLE" },
];
const base = { eventId, scannerId, packVersion: 3, authorityEpoch: 2,
  preparedAt: "2027-06-01T15:00:00.000Z", validFrom: "2027-06-01T15:00:00.000Z", validUntil: "2027-06-01T23:00:00.000Z" };
const valid = buildPack(dev, { ...base, tickets });
const clone = () => JSON.parse(JSON.stringify(valid));
const sha = (list) => createHash("sha256").update(ticketListBytes(list)).digest("hex");

const tamperedState = clone(); tamperedState.tickets[0].state = tamperedState.tickets[0].state === "ADMITTED" ? "ADMISSIBLE" : "ADMITTED";
const removed = clone(); removed.tickets.splice(1, 1); removed.ticketCount = 2; removed.ticketsSha256 = sha(removed.tickets);
const extended = clone(); extended.validUntil = "2027-06-02T23:00:00.000Z";
const forged = buildPack(impostor, { ...base, tickets }); forged.keyId = dev.keyId;
const unknownKey = clone(); unknownKey.keyId = "dev-0000000000000000";
const unsorted = clone(); unsorted.tickets.reverse();
const duplicate = clone(); duplicate.tickets[1] = { ...duplicate.tickets[0] };
const extraField = { ...clone(), note: "hello" };
const { signature: _omit, ...missingField } = clone();
const secondsOnly = clone(); secondsOnly.validFrom = "2027-06-01T15:00:00Z";
const credentialSignature = clone(); credentialSignature.signature = dev.sign({ ticketId: tickets[0].ticketId, eventId }).split(".")[5];
const windowHeader = { format: "ACQP1", trustDomain: dev.trustDomain, keyId: dev.keyId, ...base,
  validFrom: "2027-06-01T23:00:00.000Z", validUntil: "2027-06-01T23:00:00.000Z", ticketCount: 3,
  ticketsSha256: valid.ticketsSha256 };
const badWindow = { ...windowHeader, tickets: valid.tickets, signature: dev.signPackHeader(packSigningInput(windowHeader)) };
const empty = buildPack(dev, { ...base, packVersion: 1, tickets: [] });

const devVerifier = { trustDomain: "DEVELOPMENT", keySet: "development", scannerId };
const okExpect = (p) => ({ ok: true, eventId: p.eventId, scannerId: p.scannerId, packVersion: p.packVersion,
  authorityEpoch: p.authorityEpoch, validFrom: p.validFrom, validUntil: p.validUntil,
  tickets: p.tickets.map((t) => [t.ticketId, t.state]) });

const vectors = {
  description: "Offline scanner pack test vectors. Keys were generated for this file and discarded; only public halves are stored. Times are arbitrary test values, not policy. TEST DATA, not valid for entry.",
  format: "JSON document; signature = base64url ES256 (IEEE P1363) over ACQP1|<TD>|keyId|eventId|scannerId|packVersion|authorityEpoch|preparedAt|validFrom|validUntil|ticketCount|sha256hex(ticketId|state lines, sorted, \\n-joined)",
  keySets: {
    development: { trustDomain: "DEVELOPMENT", keys: [keySet(dev)] },
    production: { trustDomain: "PRODUCTION", keys: [keySet(prd)] },
  },
  packs: [
    { name: "valid for its scanner", pack: valid, verifier: devVerifier, expect: okExpect(valid) },
    { name: "valid with no tickets", pack: empty, verifier: devVerifier, expect: okExpect(empty) },
    { name: "installed on a different scanner", pack: valid, verifier: { ...devVerifier, scannerId: otherScanner }, expect: { ok: false, reason: "wrong_scanner" } },
    { name: "ticket state changed without updating the hash", pack: tamperedState, verifier: devVerifier, expect: { ok: false, reason: "ticket_list_mismatch" } },
    { name: "ticket removed with count and hash recomputed", pack: removed, verifier: devVerifier, expect: { ok: false, reason: "bad_signature" } },
    { name: "validity extended after signing", pack: extended, verifier: devVerifier, expect: { ok: false, reason: "bad_signature" } },
    { name: "signed by another key under a registered key id", pack: forged, verifier: devVerifier, expect: { ok: false, reason: "bad_signature" } },
    { name: "a ticket credential's signature offered as the pack signature", pack: credentialSignature, verifier: devVerifier, expect: { ok: false, reason: "bad_signature" } },
    { name: "unknown key id", pack: unknownKey, verifier: devVerifier, expect: { ok: false, reason: "unknown_key" } },
    { name: "development pack offered to a production verifier", pack: valid, verifier: { trustDomain: "PRODUCTION", keySet: "production", scannerId }, expect: { ok: false, reason: "untrusted_trust_domain" } },
    { name: "production-shaped pack offered to a development verifier", pack: buildPack(prd, { ...base, tickets }), verifier: devVerifier, expect: { ok: false, reason: "untrusted_trust_domain" } },
    { name: "tickets not in canonical order (malformed)", pack: unsorted, verifier: devVerifier, expect: { ok: false, reason: "malformed" } },
    { name: "duplicate ticket (malformed)", pack: duplicate, verifier: devVerifier, expect: { ok: false, reason: "malformed" } },
    { name: "unknown field (malformed)", pack: extraField, verifier: devVerifier, expect: { ok: false, reason: "malformed" } },
    { name: "missing signature (malformed)", pack: missingField, verifier: devVerifier, expect: { ok: false, reason: "malformed" } },
    { name: "timestamp without milliseconds (malformed)", pack: secondsOnly, verifier: devVerifier, expect: { ok: false, reason: "malformed" } },
    { name: "empty validity window", pack: badWindow, verifier: devVerifier, expect: { ok: false, reason: "invalid_window" } },
  ],
};
process.stdout.write(`${JSON.stringify(vectors, null, 2)}\n`);
