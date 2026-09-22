// The service's pack format and Node verifier: shared vectors (also consumed by
// the scanner's Web Crypto verifier, tests/unit/events-scanner-pack.test.ts),
// plus the properties the vectors cannot show. Regenerate the vectors with
// `node scripts/generate-pack-vectors.js > test/fixtures/pack-vectors.json`.

import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createTicketSigner, verifyCredential } from "../src/ticket-credentials.js";
import { buildPack, packSigningInput, verifyPack } from "../src/scanner-pack.js";

const vectors = JSON.parse(readFileSync(new URL("./fixtures/pack-vectors.json", import.meta.url), "utf8"));
const keyMap = (set) => new Map(set.keys.map((k) => [k.keyId, { trustDomain: k.trustDomain, publicJwk: k.publicJwk }]));

describe("service pack verifier against shared vectors", () => {
  for (const c of vectors.packs) {
    it(c.name, () => {
      const result = verifyPack(c.pack, {
        trustDomain: c.verifier.trustDomain, keys: keyMap(vectors.keySets[c.verifier.keySet]), scannerId: c.verifier.scannerId });
      if (!c.expect.ok) return assert.deepEqual(result, { ok: false, reason: c.expect.reason });
      assert.equal(result.ok, true);
      for (const field of ["eventId", "scannerId", "packVersion", "authorityEpoch", "validFrom", "validUntil"]) {
        assert.equal(result.pack[field], c.expect[field]);
      }
      assert.deepEqual([...result.pack.tickets], c.expect.tickets);
    });
  }
});

describe("pack signing", () => {
  const signer = createTicketSigner(
    generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }));
  const eventId = "8a5cd5c0-d580-4f8c-8ab1-5fdda8d73f3a";
  const ticketId = "6f1c2b9e-3d4a-4b5c-8d6e-7f8091a2b3c4";

  it("refuses to sign anything that is not a pack header, including credential bytes", () => {
    for (const input of [Buffer.from(`ACQT1|DEV|${signer.keyId}|${ticketId}|${eventId}`), Buffer.from("hello"), "ACQP1|x"]) {
      assert.throws(() => signer.signPackHeader(input), (e) => e.code === "not_a_pack_header");
    }
  });

  it("cannot turn a pack signature into a ticket credential", () => {
    const header = packSigningInput({ trustDomain: "DEVELOPMENT", keyId: signer.keyId, eventId,
      scannerId: "3b0f8a51-6c2d-4e7f-9a1b-2c3d4e5f6a7b", packVersion: 1, authorityEpoch: 1,
      preparedAt: "2027-06-01T15:00:00.000Z", validFrom: "2027-06-01T15:00:00.000Z",
      validUntil: "2027-06-01T23:00:00.000Z", ticketCount: 0, ticketsSha256: "0".repeat(64) });
    const signature = signer.signPackHeader(header);
    const keys = new Map([[signer.keyId, { trustDomain: "DEVELOPMENT", publicJwk: signer.publicJwk }]]);
    const credential = ["ACQT1", "DEV", signer.keyId, ticketId, eventId, signature].join(".");
    assert.deepEqual(verifyCredential(credential, { trustDomain: "DEVELOPMENT", keys }), { ok: false, reason: "bad_signature" });
  });

  it("sorts the ticket list and refuses a window it cannot represent", () => {
    const base = { eventId, scannerId: "3b0f8a51-6c2d-4e7f-9a1b-2c3d4e5f6a7b", packVersion: 1, authorityEpoch: 1,
      preparedAt: "2027-06-01T15:00:00.000Z", validFrom: "2027-06-01T15:00:00.000Z", validUntil: "2027-06-01T23:00:00.000Z" };
    const pack = buildPack(signer, { ...base, tickets: [
      { ticketId: "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b", state: "ADMISSIBLE" },
      { ticketId, state: "ADMISSIBLE" }] });
    assert.deepEqual(pack.tickets.map((t) => t.ticketId), [ticketId, "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b"]);
    assert.throws(() => buildPack(signer, { ...base, validUntil: base.validFrom, tickets: [] }), /invalid_window/);
    assert.throws(() => buildPack(signer, { ...base, tickets: [{ ticketId, state: "REFUNDED" }] }), /malformed ticket entry/);
  });
});
