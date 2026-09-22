// The scanner's offline verification core (Web Crypto), against test vectors
// SIGNED BY THE SERVICE'S OWN SIGNER. The service's Node verifier is checked
// against the same file (services/events-ticketing/test/credential-vectors.test.js),
// so the browser and the server cannot disagree about a credential.
//
// Cryptography is real; the keys are throwaway test keys whose private halves
// were discarded. This is not admission and not a device test.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  importVerificationKey,
  loadTrustedKeys,
  scannerTrustDomain,
  verifyTicketCredential,
  type TrustDomain,
} from "@/lib/events/scanner/verify-credential";

type Vectors = {
  keySets: Record<string, { trustDomain: TrustDomain; keys: unknown[] }>;
  keySetValidation: { name: string; trustDomain: TrustDomain; key: unknown; expect: string }[];
  credentials: {
    name: string;
    credential: string;
    verifier: { trustDomain: TrustDomain; keySet: string; expectedEventId?: string };
    expect: { ok: boolean; reason?: string; ticketId?: string; eventId?: string; keyId?: string };
  }[];
};

const vectors = JSON.parse(readFileSync(
  join(process.cwd(), "services/events-ticketing/test/fixtures/credential-vectors.json"), "utf8")) as Vectors;

describe("scanner key loading", () => {
  for (const c of vectors.keySetValidation) {
    it(c.name, async () => {
      const result = await importVerificationKey(c.key, c.trustDomain);
      expect(result.ok ? "accepted" : result.reason).toBe(c.expect);
    });
  }

  it("loads a key set, excluding what it cannot trust instead of failing open", async () => {
    const mixed = { keys: [...vectors.keySets.development.keys, ...vectors.keySets.production.keys, { nonsense: true }] };
    const { keys, rejected } = await loadTrustedKeys(mixed, "DEVELOPMENT");
    expect(keys.size).toBe(1);
    expect(rejected.map((r) => r.reason).sort()).toEqual(["malformed_key", "wrong_trust_domain"]);
  });
});

describe("scanner credential verification (shared vectors)", () => {
  for (const c of vectors.credentials) {
    it(c.name, async () => {
      const { keys } = await loadTrustedKeys(vectors.keySets[c.verifier.keySet], c.verifier.trustDomain);
      const result = await verifyTicketCredential(c.credential, {
        trustDomain: c.verifier.trustDomain, keys, expectedEventId: c.verifier.expectedEventId });
      expect(result).toEqual(c.expect.ok
        ? { ok: true, trustDomain: c.verifier.trustDomain, keyId: c.expect.keyId, ticketId: c.expect.ticketId, eventId: c.expect.eventId }
        : { ok: false, reason: c.expect.reason });
    });
  }

  it("treats non-string input as malformed", async () => {
    const { keys } = await loadTrustedKeys(vectors.keySets.development, "DEVELOPMENT");
    for (const bad of [null, undefined, 42, {}, "x".repeat(300)]) {
      expect(await verifyTicketCredential(bad, { trustDomain: "DEVELOPMENT", keys })).toEqual({ ok: false, reason: "malformed" });
    }
  });
});

describe("scanner trust domain", () => {
  it("is PRODUCTION in a production build even if development keys are requested", () => {
    expect(scannerTrustDomain({ nodeEnv: "production", acceptDevelopmentKeys: true })).toBe("PRODUCTION");
  });
  it("accepts development credentials only when explicitly asked, outside production", () => {
    expect(scannerTrustDomain({ nodeEnv: "development" })).toBe("PRODUCTION");
    expect(scannerTrustDomain({ nodeEnv: "development", acceptDevelopmentKeys: true })).toBe("DEVELOPMENT");
  });
});
