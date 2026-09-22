// Generates cross-implementation test vectors for ticket credentials.
//
// Signed with the SERVICE's signer (src/ticket-credentials.js), using keys that
// are generated here and THROWN AWAY: only public JWKs and signed test
// credentials are written. The same file is consumed by the service's Node
// verifier (test/credential-vectors.test.js) and by the browser Web Crypto
// verifier (tests/unit/events-scanner-verify.test.ts), so the two cannot drift.
//
// Usage: node scripts/generate-credential-vectors.js > test/fixtures/credential-vectors.json

import { generateKeyPairSync } from "node:crypto";
import { createTicketSigner } from "../src/ticket-credentials.js";

const pem = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" });
const dev = createTicketSigner(pem(), { trustDomain: "DEVELOPMENT" });
const impostor = createTicketSigner(pem(), { trustDomain: "DEVELOPMENT" });
const prd = createTicketSigner(pem(), { trustDomain: "PRODUCTION", kind: "test-only-production-shaped" });

const ticketId = "6f1c2b9e-3d4a-4b5c-8d6e-7f8091a2b3c4";
const eventId = "8a5cd5c0-d580-4f8c-8ab1-5fdda8d73f3a";
const otherEvent = "00000000-0000-4000-8000-000000000000";
const valid = dev.sign({ ticketId, eventId });
const parts = valid.split(".");
const flip = (s) => (s[0] === "A" ? "B" : "A") + s.slice(1);
const forged = impostor.sign({ ticketId, eventId }).split(".");
forged[2] = dev.keyId;

const keySet = (signer) => ({ keyId: signer.keyId, trustDomain: signer.trustDomain, algorithm: "ES256", publicJwk: signer.publicJwk });

const vectors = {
  description: "Ticket credential test vectors. Keys were generated for this file and discarded; only public halves are stored. TEST DATA, not valid for entry.",
  format: "ACQT1.<TD>.<keyId>.<ticketId>.<eventId>.<base64url ES256 IEEE-P1363 signature>",
  keySets: {
    development: { trustDomain: "DEVELOPMENT", keys: [keySet(dev)] },
    production: { trustDomain: "PRODUCTION", keys: [keySet(prd)] },
  },
  keySetValidation: [
    { name: "accepts a well-formed development key", trustDomain: "DEVELOPMENT", key: keySet(dev), expect: "accepted" },
    { name: "rejects a key that carries a private member", trustDomain: "DEVELOPMENT",
      key: { ...keySet(dev), publicJwk: { ...dev.publicJwk, d: "AAAA" } }, expect: "private_key_material" },
    { name: "rejects a key whose id is not derived from its public key", trustDomain: "DEVELOPMENT",
      key: { ...keySet(dev), publicJwk: impostor.publicJwk }, expect: "key_id_mismatch" },
    { name: "excludes a key from another trust domain", trustDomain: "PRODUCTION", key: keySet(dev), expect: "wrong_trust_domain" },
    { name: "rejects an unsupported algorithm", trustDomain: "DEVELOPMENT", key: { ...keySet(dev), algorithm: "RS256" }, expect: "unsupported_key" },
  ],
  credentials: [
    { name: "valid for its event", credential: valid, verifier: { trustDomain: "DEVELOPMENT", keySet: "development", expectedEventId: eventId },
      expect: { ok: true, ticketId, eventId, keyId: dev.keyId } },
    { name: "wrong event", credential: valid, verifier: { trustDomain: "DEVELOPMENT", keySet: "development", expectedEventId: otherEvent },
      expect: { ok: false, reason: "wrong_event" } },
    { name: "tampered signature", credential: [...parts.slice(0, 5), flip(parts[5])].join("."),
      verifier: { trustDomain: "DEVELOPMENT", keySet: "development", expectedEventId: eventId }, expect: { ok: false, reason: "bad_signature" } },
    { name: "tampered ticket id", credential: [...parts.slice(0, 3), "11111111-1111-4111-8111-111111111111", ...parts.slice(4)].join("."),
      verifier: { trustDomain: "DEVELOPMENT", keySet: "development" }, expect: { ok: false, reason: "bad_signature" } },
    { name: "signed by another key under a registered key id", credential: forged.join("."),
      verifier: { trustDomain: "DEVELOPMENT", keySet: "development" }, expect: { ok: false, reason: "bad_signature" } },
    { name: "unknown key id", credential: [parts[0], parts[1], "dev-0000000000000000", ...parts.slice(3)].join("."),
      verifier: { trustDomain: "DEVELOPMENT", keySet: "development" }, expect: { ok: false, reason: "unknown_key" } },
    { name: "development credential offered to a production verifier", credential: valid,
      verifier: { trustDomain: "PRODUCTION", keySet: "production", expectedEventId: eventId }, expect: { ok: false, reason: "untrusted_trust_domain" } },
    { name: "production-shaped credential offered to a development verifier", credential: prd.sign({ ticketId, eventId }),
      verifier: { trustDomain: "DEVELOPMENT", keySet: "development" }, expect: { ok: false, reason: "untrusted_trust_domain" } },
    { name: "upper-cased (malformed)", credential: valid.toUpperCase(),
      verifier: { trustDomain: "DEVELOPMENT", keySet: "development" }, expect: { ok: false, reason: "malformed" } },
    { name: "trailing character (malformed)", credential: `${valid}x`,
      verifier: { trustDomain: "DEVELOPMENT", keySet: "development" }, expect: { ok: false, reason: "malformed" } },
    { name: "leading whitespace (malformed)", credential: ` ${valid}`,
      verifier: { trustDomain: "DEVELOPMENT", keySet: "development" }, expect: { ok: false, reason: "malformed" } },
    { name: "wrong version (malformed)", credential: valid.replace("ACQT1", "ACQT2"),
      verifier: { trustDomain: "DEVELOPMENT", keySet: "development" }, expect: { ok: false, reason: "malformed" } },
  ],
};
process.stdout.write(`${JSON.stringify(vectors, null, 2)}\n`);
