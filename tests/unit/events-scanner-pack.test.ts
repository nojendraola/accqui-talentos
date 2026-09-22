// The scanner's pack verifier (Web Crypto) against vectors SIGNED BY THE
// SERVICE's pack builder. The service's Node verifier reads the same file
// (services/events-ticketing/test/scanner-pack.test.js). Throwaway keys; the
// times are arbitrary test values, not policy.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyScannerPack } from "@/lib/events/scanner/pack";
import { loadTrustedKeys, type TrustDomain } from "@/lib/events/scanner/verify-credential";

type PackVectors = {
  keySets: Record<string, { trustDomain: TrustDomain; keys: unknown[] }>;
  packs: {
    name: string;
    pack: unknown;
    verifier: { trustDomain: TrustDomain; keySet: string; scannerId: string };
    expect: { ok: boolean; reason?: string; eventId?: string; scannerId?: string; packVersion?: number;
      authorityEpoch?: number; validFrom?: string; validUntil?: string; tickets?: [string, string][] };
  }[];
};

const vectors = JSON.parse(readFileSync(
  join(process.cwd(), "services/events-ticketing/test/fixtures/pack-vectors.json"), "utf8")) as PackVectors;

describe("scanner pack verification (shared vectors)", () => {
  for (const c of vectors.packs) {
    it(c.name, async () => {
      const { keys } = await loadTrustedKeys(vectors.keySets[c.verifier.keySet], c.verifier.trustDomain);
      const result = await verifyScannerPack(c.pack, { trustDomain: c.verifier.trustDomain, keys, scannerId: c.verifier.scannerId });
      if (!c.expect.ok) {
        expect(result).toEqual({ ok: false, reason: c.expect.reason });
        return;
      }
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { tickets, ...rest } = result.pack;
      expect(rest).toMatchObject({ eventId: c.expect.eventId, scannerId: c.expect.scannerId, packVersion: c.expect.packVersion,
        authorityEpoch: c.expect.authorityEpoch, validFrom: c.expect.validFrom, validUntil: c.expect.validUntil });
      expect([...tickets]).toEqual(c.expect.tickets);
    });
  }

  it("treats non-documents as malformed", async () => {
    const { keys } = await loadTrustedKeys(vectors.keySets.development, "DEVELOPMENT");
    for (const bad of [null, undefined, 42, "pack", [], {}]) {
      expect(await verifyScannerPack(bad, { trustDomain: "DEVELOPMENT", keys, scannerId: vectors.packs[0].verifier.scannerId }))
        .toEqual({ ok: false, reason: "malformed" });
    }
  });
});
