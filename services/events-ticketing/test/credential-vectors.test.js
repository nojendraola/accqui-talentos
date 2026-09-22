// The service's Node verifier against the shared credential test vectors.
// The scanner's Web Crypto verifier is checked against the same file
// (tests/unit/events-scanner-verify.test.ts). Regenerate the file with
// `node scripts/generate-credential-vectors.js > test/fixtures/credential-vectors.json`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { verifyCredential } from "../src/ticket-credentials.js";

const vectors = JSON.parse(readFileSync(new URL("./fixtures/credential-vectors.json", import.meta.url), "utf8"));

describe("service verifier against shared credential vectors", () => {
  for (const c of vectors.credentials) {
    it(c.name, () => {
      const set = vectors.keySets[c.verifier.keySet];
      const keys = new Map(set.keys.map((k) => [k.keyId, { trustDomain: k.trustDomain, publicJwk: k.publicJwk }]));
      const result = verifyCredential(c.credential, {
        trustDomain: c.verifier.trustDomain, keys, expectedEventId: c.verifier.expectedEventId });
      assert.equal(result.ok, c.expect.ok);
      if (c.expect.ok) {
        assert.equal(result.ticketId, c.expect.ticketId);
        assert.equal(result.eventId, c.expect.eventId);
        assert.equal(result.keyId, c.expect.keyId);
      } else {
        assert.equal(result.reason, c.expect.reason);
      }
    });
  }
});
