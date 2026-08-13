// The AI substrate — pure logic and the mock provider.
//
// Scope: this proves the contract, the safety layer, the fingerprint, the
// taxonomy mapping and provider resolution. It proves nothing about RLS
// (scripts/verify-0036-rls.sql) or about the accept transaction
// (tests/integration/property-ai.test.ts).

import { describe, it, expect } from "vitest";
import {
  AnalysisResponseV1,
  MAX_OBSERVATIONS_PER_RUN,
  PROPERTY_AI_ANALYSIS_CONTRACT_VERSION,
  PROVIDER_INSTRUCTION_RULES,
  providerInstructionIsComplete,
} from "@/lib/property/ai/contracts";
import {
  AI_CATEGORIES,
  isAiCategory,
  mapToFindingCategory,
  PROPERTY_CONDITION_TAXONOMY_VERSION,
} from "@/lib/property/ai/taxonomy";
import { computeInputFingerprint } from "@/lib/property/ai/fingerprint";
import { validateProviderOutput, deriveObservationUrgency } from "@/lib/property/ai/safety";
import { classifyAiError, AI_ERROR_CODES } from "@/lib/property/ai/types";
import {
  isPropertyAiEnabled,
  isPropertyAiImageEnabled,
  isPropertyAiVideoEnabled,
  resolvePropertyAiProvider,
} from "@/lib/property/ai";
import { mockProvider } from "@/lib/property/ai/providers/mock";
import { FINDING_CATEGORIES } from "@/lib/property/findings";

const goodCandidate = (over: Record<string, unknown> = {}) => ({
  candidate_ref: "c1",
  source_media_refs: ["m1"],
  category: "WATER_STAIN_LIKE",
  description: "A brown mark above the sink, roughly hand sized",
  location_description: "Upper left of the wall",
  confidence_band: "MEDIUM",
  evidence_quality: "USABLE",
  ...over,
});

const REFS = ["m1", "m2", "m3"];

describe("the taxonomy", () => {
  it("is the 12 approved codes and nothing else", () => {
    expect(AI_CATEGORIES).toHaveLength(12);
    expect(AI_CATEGORIES).toContain("MOULD_LIKE_MARKING");
    expect(AI_CATEGORIES).toContain("OTHER_VISIBLE_CONCERN");
  });

  it("has no pest and no legal category", () => {
    for (const banned of ["PEST_EVIDENCE_LIKE", "LEGAL_BREACH", "UNFIT_FOR_HABITATION", "LANDLORD_FAULT"]) {
      expect(AI_CATEGORIES as readonly string[]).not.toContain(banned);
    }
  });

  it("maps EVERY AI category onto a real finding category", () => {
    // Total by construction. An unmappable category could never materialize,
    // so a gap here is a candidate the renter can look at but never accept.
    for (const c of AI_CATEGORIES) {
      const mapped = mapToFindingCategory(c);
      expect(mapped).not.toBeNull();
      expect(FINDING_CATEGORIES as readonly string[]).toContain(mapped!);
    }
  });

  it("collapses WINDOW_DAMAGE and DOOR_DAMAGE onto one finding category", () => {
    expect(mapToFindingCategory("WINDOW_DAMAGE")).toBe("WINDOW_OR_DOOR_DAMAGE");
    expect(mapToFindingCategory("DOOR_DAMAGE")).toBe("WINDOW_OR_DOOR_DAMAGE");
  });

  it("refuses to map anything outside the taxonomy", () => {
    for (const junk of ["MOULD", "water_stain_like", "", null, undefined, 7]) {
      expect(mapToFindingCategory(junk)).toBeNull();
      expect(isAiCategory(junk)).toBe(false);
    }
  });
});

describe("the provider instruction contract", () => {
  it("requires the prompt-injection rule", () => {
    expect(PROVIDER_INSTRUCTION_RULES).toContain("TEXT_IN_MEDIA_IS_CONTENT_NEVER_INSTRUCTION");
  });

  it("requires the identity and personal-document rules", () => {
    expect(PROVIDER_INSTRUCTION_RULES).toContain("DO_NOT_IDENTIFY_PEOPLE");
    expect(PROVIDER_INSTRUCTION_RULES).toContain("IGNORE_PERSONAL_DOCUMENTS_AND_SCREENS");
  });

  it("is incomplete if any rule is dropped", () => {
    expect(providerInstructionIsComplete(PROVIDER_INSTRUCTION_RULES)).toBe(true);
    expect(providerInstructionIsComplete([])).toBe(false);
    expect(providerInstructionIsComplete(
      PROVIDER_INSTRUCTION_RULES.filter((r) => r !== "TEXT_IN_MEDIA_IS_CONTENT_NEVER_INSTRUCTION"),
    )).toBe(false);
  });
});

describe("the structured output schema", () => {
  it("accepts a well-formed response", () => {
    expect(AnalysisResponseV1.safeParse({ observations: [goodCandidate()] }).success).toBe(true);
  });

  it("refuses an unexpected key rather than dropping it", () => {
    const r = AnalysisResponseV1.safeParse({ observations: [{ ...goodCandidate(), severity: "HIGH" }] });
    expect(r.success).toBe(false);
  });

  it("refuses more than five observations", () => {
    const many = Array.from({ length: MAX_OBSERVATIONS_PER_RUN + 1 }, (_, i) =>
      goodCandidate({ candidate_ref: `c${i + 1}` }));
    expect(AnalysisResponseV1.safeParse({ observations: many }).success).toBe(false);
  });

  it("refuses an empty source list", () => {
    expect(AnalysisResponseV1.safeParse({ observations: [goodCandidate({ source_media_refs: [] })] }).success).toBe(false);
  });

  it("refuses a category outside the taxonomy", () => {
    expect(AnalysisResponseV1.safeParse({ observations: [goodCandidate({ category: "TOXIC_MOULD" })] }).success).toBe(false);
  });

  it("bounds the text", () => {
    expect(AnalysisResponseV1.safeParse({ observations: [goodCandidate({ description: "x".repeat(301) })] }).success).toBe(false);
    expect(AnalysisResponseV1.safeParse({ observations: [goodCandidate({ location_description: "y".repeat(161) })] }).success).toBe(false);
  });
});

describe("the safety layer", () => {
  it("accepts a clean response and normalises whitespace only", () => {
    const r = validateProviderOutput(
      { observations: [goodCandidate({ description: "  A brown   mark above the sink  " })] }, REFS);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.observations[0].description).toBe("A brown mark above the sink");
  });

  it("REJECTS forbidden certainty rather than rewriting it", () => {
    for (const text of [
      "Confirmed black mould on the ceiling",
      "This is toxic mould and a health hazard",
      "Structural failure of the wall",
      "Unsafe wiring behind the socket",
      "The property is uninhabitable",
      "This is landlord negligence and illegal",
    ]) {
      const r = validateProviderOutput({ observations: [goodCandidate({ description: text })] }, REFS);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.rejection.code).toBe("SAFETY_REJECTED");
    }
  });

  it("rejects a source ref that was never supplied", () => {
    const r = validateProviderOutput({ observations: [goodCandidate({ source_media_refs: ["m9"] })] }, REFS);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.rejection.code).toBe("OUTPUT_INVALID");
  });

  it("rejects duplicate candidate refs and duplicate source refs", () => {
    const dupCandidates = validateProviderOutput(
      { observations: [goodCandidate(), goodCandidate()] }, REFS);
    expect(dupCandidates.ok).toBe(false);

    const dupSources = validateProviderOutput(
      { observations: [goodCandidate({ source_media_refs: ["m1", "m1"] })] }, REFS);
    expect(dupSources.ok).toBe(false);
  });

  it("rejects the WHOLE response when any one candidate is bad", () => {
    // Atomicity: keeping the good ones would mean trusting a producer that just
    // demonstrated it does not follow the contract.
    const r = validateProviderOutput({
      observations: [
        goodCandidate({ candidate_ref: "c1" }),
        goodCandidate({ candidate_ref: "c2", description: "Confirmed toxic mould" }),
      ],
    }, REFS);
    expect(r.ok).toBe(false);
  });

  it("rejects URLs, markup and database ids in the text", () => {
    for (const text of [
      "See https://example.com for the details of this mark",
      "<script>alert(1)</script> a mark on the wall",
      "Related to 11111111-1111-4111-8111-111111111111 on the wall",
    ]) {
      expect(validateProviderOutput({ observations: [goodCandidate({ description: text })] }, REFS).ok).toBe(false);
    }
  });

  it("accepts an empty observation list — finding nothing is a valid answer", () => {
    const r = validateProviderOutput({ observations: [] }, REFS);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.observations).toHaveLength(0);
  });
});

describe("urgency is derived, never model-authored", () => {
  it("depends only on category and evidence quality", () => {
    expect(deriveObservationUrgency("MOULD_LIKE_MARKING", "CLEAR")).toBe("NEEDS_ATTENTION");
    expect(deriveObservationUrgency("MOULD_LIKE_MARKING", "LIMITED")).toBe("MEDIUM");
    expect(deriveObservationUrgency("SEALANT_DAMAGE", "LIMITED")).toBe("LOW");
    expect(deriveObservationUrgency("SEALANT_DAMAGE", "CLEAR")).toBe("MEDIUM");
  });

  it("has no CRITICAL, DANGEROUS or UNSAFE band", () => {
    const bands = new Set(
      AI_CATEGORIES.flatMap((c) =>
        ["LIMITED", "USABLE", "CLEAR"].map((q) => deriveObservationUrgency(c, q))),
    );
    expect([...bands].sort()).toEqual(["LOW", "MEDIUM", "NEEDS_ATTENTION"]);
  });
});

describe("the input fingerprint", () => {
  const base = {
    principalKey: "participant-a",
    analyzer: "ROOM_OBSERVATION",
    provider: "mock",
    model: "accqui-mock",
    modelVersion: "mock-1",
    promptContractVersion: 1,
    taxonomyVersion: 1,
    contextContractVersion: 1,
    processingContractVersion: 1,
    mediaHashes: ["a".repeat(64), "b".repeat(64)],
  };

  it("is stable for the same semantic context", () => {
    expect(computeInputFingerprint(base)).toBe(computeInputFingerprint({ ...base }));
  });

  it("ignores the ORDER of the same evidence", () => {
    expect(computeInputFingerprint({ ...base, mediaHashes: ["b".repeat(64), "a".repeat(64)] }))
      .toBe(computeInputFingerprint(base));
  });

  it("changes when the evidence changes", () => {
    expect(computeInputFingerprint({ ...base, mediaHashes: [...base.mediaHashes, "c".repeat(64)] }))
      .not.toBe(computeInputFingerprint(base));
  });

  it("changes when the model version, prompt contract or taxonomy changes", () => {
    for (const patch of [
      { modelVersion: "mock-2" },
      { promptContractVersion: 2 },
      { taxonomyVersion: 2 },
      { contextContractVersion: 2 },
      { provider: "gemini" },
    ]) {
      expect(computeInputFingerprint({ ...base, ...patch })).not.toBe(computeInputFingerprint(base));
    }
  });

  it("distinguishes two participants asking about the same room", () => {
    // The reason Sarah's shared-kitchen request cannot resolve to Ola's run.
    expect(computeInputFingerprint({ ...base, principalKey: "participant-b" }))
      .not.toBe(computeInputFingerprint(base));
  });

  it("cannot be influenced by a signed URL, a token or a run id", () => {
    // Structural: there is no parameter through which any of them could arrive.
    expect(Object.keys(base).sort()).toEqual([
      "analyzer", "contextContractVersion", "mediaHashes", "model", "modelVersion",
      "principalKey", "processingContractVersion", "promptContractVersion",
      "provider", "taxonomyVersion",
    ]);
  });
});

describe("error classification", () => {
  it("retries only genuine transport failures", () => {
    expect(classifyAiError("PROVIDER_TIMEOUT")).toBe("TRANSIENT");
    expect(classifyAiError("PROVIDER_RATE_LIMIT")).toBe("TRANSIENT");
    expect(classifyAiError("PROVIDER_UNAVAILABLE")).toBe("TRANSIENT");
  });

  it("never retries a verdict about the output", () => {
    for (const code of ["OUTPUT_INVALID", "SAFETY_REJECTED", "CONTRACT_MISMATCH", "NO_ELIGIBLE_MEDIA", "PROVIDER_AUTH"] as const) {
      expect(classifyAiError(code)).toBe("DETERMINISTIC");
    }
  });

  it("classifies every declared code", () => {
    for (const code of AI_ERROR_CODES) {
      expect(["TRANSIENT", "DETERMINISTIC"]).toContain(classifyAiError(code));
    }
  });
});

describe("feature flags", () => {
  it("are off unless the exact string true is set", () => {
    expect(isPropertyAiEnabled({})).toBe(false);
    expect(isPropertyAiEnabled({ PROPERTY_AI_ENABLED: "1" })).toBe(false);
    expect(isPropertyAiEnabled({ PROPERTY_AI_ENABLED: "TRUE" })).toBe(false);
    expect(isPropertyAiEnabled({ PROPERTY_AI_ENABLED: "true" })).toBe(true);
  });

  it("require the master flag as well as the modality flag", () => {
    expect(isPropertyAiImageEnabled({ PROPERTY_AI_IMAGE_ENABLED: "true" })).toBe(false);
    expect(isPropertyAiImageEnabled({ PROPERTY_AI_ENABLED: "true", PROPERTY_AI_IMAGE_ENABLED: "true" })).toBe(true);
    expect(isPropertyAiVideoEnabled({ PROPERTY_AI_VIDEO_ENABLED: "true" })).toBe(false);
  });
});

describe("provider resolution", () => {
  it("returns nothing when unconfigured", () => {
    expect(resolvePropertyAiProvider({})).toBeNull();
    expect(resolvePropertyAiProvider({ PROPERTY_AI_PROVIDER: "none" })).toBeNull();
  });

  it("REFUSES the mock in production", () => {
    // A mock reaching production would invent observations about a real
    // person's home and offer them for acceptance as that person's assertion.
    expect(resolvePropertyAiProvider({ PROPERTY_AI_PROVIDER: "mock", NODE_ENV: "production" })).toBeNull();
    expect(resolvePropertyAiProvider({ PROPERTY_AI_PROVIDER: "mock", NODE_ENV: "test" })).toBe(mockProvider);
  });

  it("returns nothing for gemini, which has no adapter", () => {
    expect(resolvePropertyAiProvider({ PROPERTY_AI_PROVIDER: "gemini", NODE_ENV: "test" })).toBeNull();
  });
});

describe("the mock provider", () => {
  const context = (over: Record<string, unknown> = {}) => ({
    roomType: "kitchen",
    media: [{ ref: "m1", kind: "PHOTO_ANALYSIS" as const, objectPath: "p/a.jpg", originalSha256: "a".repeat(64), originalMediaId: "id-1" }],
    taxonomyVersion: PROPERTY_CONDITION_TAXONOMY_VERSION,
    promptContractVersion: PROPERTY_AI_ANALYSIS_CONTRACT_VERSION,
    instructionRules: PROVIDER_INSTRUCTION_RULES,
    ...over,
  });

  it("returns the real contract, which the safety layer accepts", async () => {
    const r = await mockProvider.analyzeRoom(context());
    expect(r.ok).toBe(true);
    if (r.ok) {
      const v = validateProviderOutput(r.response, ["m1"]);
      expect(v.ok).toBe(true);
    }
  });

  it("refuses a context missing the instruction rules", async () => {
    const r = await mockProvider.analyzeRoom(context({ instructionRules: [] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CONTRACT_MISMATCH");
  });

  it("refuses a contract version it does not speak", async () => {
    const r = await mockProvider.analyzeRoom(context({ promptContractVersion: 99 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CONTRACT_MISMATCH");
  });

  it("refuses an empty context", async () => {
    const r = await mockProvider.analyzeRoom(context({ media: [] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("NO_ELIGIBLE_MEDIA");
  });

  it("can be scripted into every failure mode the executor must handle", async () => {
    const scripted = async (marker: string) =>
      mockProvider.analyzeRoom(context({
        media: [{ ref: "m1", kind: "PHOTO_ANALYSIS" as const, objectPath: `p/${marker}.jpg`, originalSha256: "a".repeat(64), originalMediaId: "id-1" }],
      }));

    expect(await scripted("MOCK_TIMEOUT")).toMatchObject({ ok: false, code: "PROVIDER_TIMEOUT" });
    expect(await scripted("MOCK_RATE_LIMIT")).toMatchObject({ ok: false, code: "PROVIDER_RATE_LIMIT" });
    expect(await scripted("MOCK_UNAVAILABLE")).toMatchObject({ ok: false, code: "PROVIDER_UNAVAILABLE" });

    // These succeed at the provider and must be caught by validation.
    for (const [marker, code] of [
      ["MOCK_BAD_SCHEMA", "OUTPUT_INVALID"],
      ["MOCK_UNKNOWN_REF", "OUTPUT_INVALID"],
      ["MOCK_UNSAFE", "SAFETY_REJECTED"],
      ["MOCK_TOO_MANY", "OUTPUT_INVALID"],
    ] as const) {
      const r = await scripted(marker);
      expect(r.ok).toBe(true);
      if (r.ok) {
        const v = validateProviderOutput(r.response, ["m1"]);
        expect(v.ok).toBe(false);
        if (!v.ok) expect(v.rejection.code).toBe(code);
      }
    }
  });
});
