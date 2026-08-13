// The deterministic identity of an analysis RESULT.
//
// Replay detection used to compare observation COUNT, so a delivery retry and a
// completely different five-observation result were the same thing: the second
// returned 200 `replayed: true` and committed truth was reported as agreeing
// with something it had never seen. These tests are the shape of that bug —
// every "same count, changed X" case below passed the old check.

import { describe, expect, it } from "vitest";
import {
  computeResultFingerprint,
  type ResultObservation,
} from "@/lib/property/ai/fingerprint";

const obs = (over: Partial<ResultObservation> = {}): ResultObservation => ({
  category: "DAMP_OR_MOULD",
  description: "A dark patch on the wall above the skirting.",
  locationDescription: "behind the door",
  confidenceBand: "MEDIUM",
  evidenceQuality: "USABLE",
  sourceMediaIds: ["11111111-1111-1111-1111-111111111111"],
  ...over,
});

const BASE = [obs(), obs({ category: "SURFACE_DAMAGE", description: "A chip in the worktop edge." })];

describe("computeResultFingerprint", () => {
  it("is stable for the same result delivered twice", () => {
    expect(computeResultFingerprint(BASE)).toBe(computeResultFingerprint(BASE));
    // A fresh array of equal values, not the same reference.
    expect(computeResultFingerprint([obs()])).toBe(computeResultFingerprint([obs()]));
  });

  // ── the four "same count" cases the old check could not see ──

  it("changes when a DESCRIPTION changes", () => {
    const changed = [obs({ description: "A dark patch on the ceiling." }), BASE[1]];
    expect(changed).toHaveLength(BASE.length);
    expect(computeResultFingerprint(changed)).not.toBe(computeResultFingerprint(BASE));
  });

  it("changes when a CATEGORY changes", () => {
    const changed = [obs({ category: "SURFACE_DAMAGE" }), BASE[1]];
    expect(changed).toHaveLength(BASE.length);
    expect(computeResultFingerprint(changed)).not.toBe(computeResultFingerprint(BASE));
  });

  it("changes when the SOURCE REFS change", () => {
    // Same wording, same category — but citing a different photograph. That is
    // a different claim about somebody's home.
    const changed = [obs({ sourceMediaIds: ["22222222-2222-2222-2222-222222222222"] }), BASE[1]];
    expect(changed).toHaveLength(BASE.length);
    expect(computeResultFingerprint(changed)).not.toBe(computeResultFingerprint(BASE));
  });

  it("changes when LOCATION, CONFIDENCE or EVIDENCE QUALITY change", () => {
    for (const over of [
      { locationDescription: "by the window" },
      { locationDescription: null },
      { confidenceBand: "LOW" },
      { evidenceQuality: "LIMITED" },
    ] as Partial<ResultObservation>[]) {
      const changed = [obs(over), BASE[1]];
      expect(computeResultFingerprint(changed), JSON.stringify(over))
        .not.toBe(computeResultFingerprint(BASE));
    }
  });

  it("changes when the COUNT changes", () => {
    expect(computeResultFingerprint([BASE[0]])).not.toBe(computeResultFingerprint(BASE));
    expect(computeResultFingerprint([...BASE, obs({ category: "APPLIANCE_CONDITION" })]))
      .not.toBe(computeResultFingerprint(BASE));
  });

  it("distinguishes an empty result from a dropped observation", () => {
    expect(computeResultFingerprint([])).not.toBe(computeResultFingerprint([obs()]));
    // And an empty result is stable, not a special case that collides.
    expect(computeResultFingerprint([])).toBe(computeResultFingerprint([]));
  });

  // ── what must NOT change it ──

  it("ignores the ORDER the model emitted observations in", () => {
    expect(computeResultFingerprint([...BASE].reverse())).toBe(computeResultFingerprint(BASE));
  });

  it("ignores the order of source refs within one observation", () => {
    const a = [obs({ sourceMediaIds: ["aaa", "bbb", "ccc"] })];
    const b = [obs({ sourceMediaIds: ["ccc", "aaa", "bbb"] })];
    expect(computeResultFingerprint(a)).toBe(computeResultFingerprint(b));
  });

  it("ignores whitespace re-wrapping of the same wording", () => {
    const a = [obs({ description: "A dark patch on the wall." })];
    const b = [obs({ description: "  A dark   patch\non the wall.  " })];
    expect(computeResultFingerprint(a)).toBe(computeResultFingerprint(b));
  });

  it("cannot be confused by field values that look like the separator", () => {
    // A description containing the characters a naive join would use must not
    // be able to impersonate a different field layout.
    const a = [obs({ category: "A|B", description: "C" })];
    const b = [obs({ category: "A", description: "B|C" })];
    expect(computeResultFingerprint(a)).not.toBe(computeResultFingerprint(b));

    const c = [obs({ locationDescription: "x,y", sourceMediaIds: ["z"] })];
    const d = [obs({ locationDescription: "x", sourceMediaIds: ["y", "z"] })];
    expect(computeResultFingerprint(c)).not.toBe(computeResultFingerprint(d));
  });

  it("is a sha256 hex digest, and never collides with an input fingerprint", async () => {
    const fp = computeResultFingerprint(BASE);
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    // The version tags differ ("r1" vs "v1"), so the two families are disjoint
    // by construction — this pins that they are not accidentally the same call.
    const { computeInputFingerprint } = await import("@/lib/property/ai/fingerprint");
    expect(fp).not.toBe(
      computeInputFingerprint({
        principalKey: "p", analyzer: "ROOM_OBSERVATION", provider: "gemini",
        model: "m", modelVersion: "mv", promptContractVersion: 1, taxonomyVersion: 1,
        contextContractVersion: 1, processingContractVersion: 1, mediaHashes: [],
      }),
    );
  });
});
