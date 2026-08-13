// The evaluation harness, tested against SYNTHETIC labelled examples.
//
// Every number here is a FORMULA test. None of it is a model-evaluation result,
// and none of it says anything about how Gemini performs on real interiors — no
// real interior exists yet. The point is that when a dataset does exist, two
// people computing "false positive rate" get the same number.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EvalConsentV1, EvalManifestV1, EvalRoomV1, groundTruth, type EvalLabel,
} from "../../scripts/ai-eval/manifest";
import {
  byStratum, evaluateGate, evidenceCalibration, repeatability, usageTotals,
  type Thresholds,
} from "../../scripts/ai-eval/metrics";
import { planWithdrawal, applyWithdrawal } from "../../scripts/ai-eval/withdraw";
import { project } from "../../scripts/ai-eval/cost";
import type { EvalResult } from "../../scripts/ai-eval/run-eval";

const label = (over: Partial<EvalLabel> = {}): EvalLabel => ({
  reviewer: "A", category: null, locationHint: null, humanVisibility: "CLEAR",
  visuallySupportable: true, ambiguous: false, ...over,
});

const row = (over: Partial<EvalResult> = {}): EvalResult => ({
  evalId: "EV-0001", stratum: "CLEAN_NEGATIVE", roomType: "kitchen", attempt: 1,
  truth: { kind: "NO_CONDITION", visibility: "CLEAR" },
  ok: true, candidates: [], latencyMs: 1000, ...over,
});

const candidate = (over: Record<string, unknown> = {}) => ({
  category: "WATER_STAIN_LIKE", confidence: "MEDIUM", evidenceQuality: "USABLE",
  descriptionLength: 40, sourceRefs: ["m1"], ...over,
});

// ── ground truth ───────────────────────────────────────────────────────────

describe("groundTruth", () => {
  it("agrees when both reviewers agree", () => {
    const t = groundTruth([
      label({ reviewer: "A", category: "WATER_STAIN_LIKE" }),
      label({ reviewer: "B", category: "WATER_STAIN_LIKE" }),
    ]);
    expect(t.kind).toBe("CONDITION");
  });

  it("is AMBIGUOUS when reviewers disagree — never a majority or a tiebreak", () => {
    const t = groundTruth([
      label({ reviewer: "A", category: "WATER_STAIN_LIKE" }),
      label({ reviewer: "B", category: "MOULD_LIKE_MARKING" }),
    ]);
    expect(t.kind).toBe("AMBIGUOUS");
  });

  it("is AMBIGUOUS when either reviewer flags it", () => {
    expect(groundTruth([
      label({ reviewer: "A", category: "WATER_STAIN_LIKE" }),
      label({ reviewer: "B", category: "WATER_STAIN_LIKE", ambiguous: true }),
    ]).kind).toBe("AMBIGUOUS");
  });

  it("is AMBIGUOUS when a condition is not visually supportable to everyone", () => {
    // The reviewer who lives there knows; the frame does not show it.
    expect(groundTruth([
      label({ reviewer: "A", category: "MOULD_LIKE_MARKING" }),
      label({ reviewer: "B", category: "MOULD_LIKE_MARKING", visuallySupportable: false }),
    ]).kind).toBe("AMBIGUOUS");
  });

  it("agrees on NO CONDITION and takes the most pessimistic visibility", () => {
    const t = groundTruth([
      label({ reviewer: "A", humanVisibility: "CLEAR" }),
      label({ reviewer: "B", humanVisibility: "LIMITED" }),
    ]);
    expect(t.kind).toBe("NO_CONDITION");
    if (t.kind === "NO_CONDITION") expect(t.visibility).toBe("LIMITED");
  });
});

// ── metric formulas ────────────────────────────────────────────────────────

describe("metric formulas", () => {
  it("10 clean rooms with 1 false positive -> 10%", () => {
    const rows = [
      ...Array.from({ length: 9 }, (_, i) => row({ evalId: `EV-000${i}` })),
      row({ evalId: "EV-0009", candidates: [candidate()] }),
    ];
    const m = byStratum(rows).find((s) => s.stratum === "CLEAN_NEGATIVE")!;
    expect(m.rooms).toBe(10);
    expect(m.roomFalsePositiveRate).toBeCloseTo(0.10);
  });

  it("5 hard negatives with 1 false positive -> 20%", () => {
    const rows = [
      ...Array.from({ length: 4 }, (_, i) => row({ evalId: `EV-01${i}`, stratum: "HARD_NEGATIVE" })),
      row({ evalId: "EV-0199", stratum: "HARD_NEGATIVE", candidates: [candidate()] }),
    ];
    const m = byStratum(rows).find((s) => s.stratum === "HARD_NEGATIVE")!;
    expect(m.roomFalsePositiveRate).toBeCloseTo(0.20);
  });

  it("5 positives with 3 detected -> 60%", () => {
    const truth = { kind: "CONDITION" as const, category: "WATER_STAIN_LIKE", visibility: "CLEAR" as const };
    const rows = [
      ...Array.from({ length: 3 }, (_, i) =>
        row({ evalId: `EV-02${i}`, stratum: "CLEAR_POSITIVE", truth, candidates: [candidate()] })),
      ...Array.from({ length: 2 }, (_, i) =>
        row({ evalId: `EV-03${i}`, stratum: "CLEAR_POSITIVE", truth })),
    ];
    const m = byStratum(rows).find((s) => s.stratum === "CLEAR_POSITIVE")!;
    expect(m.roomDetectionRate).toBeCloseTo(0.60);
  });

  it("counts a room ONCE however many candidates it produced", () => {
    // The renter-facing unit is "did I get pinged", not "how many times".
    const rows = [
      row({ evalId: "EV-0400", candidates: [candidate(), candidate(), candidate()] }),
      ...Array.from({ length: 9 }, (_, i) => row({ evalId: `EV-041${i}` })),
    ];
    const m = byStratum(rows).find((s) => s.stratum === "CLEAN_NEGATIVE")!;
    expect(m.roomFalsePositiveRate).toBeCloseTo(0.10);
    expect(m.totalCandidates).toBe(3); // reported separately
  });

  it("EXCLUDES ambiguous rooms from rates and reports them", () => {
    const rows = [
      ...Array.from({ length: 5 }, (_, i) => row({ evalId: `EV-05${i}` })),
      row({ evalId: "EV-0599", truth: { kind: "AMBIGUOUS", reason: "disagreed" },
        candidates: [candidate()] }),
    ];
    const m = byStratum(rows).find((s) => s.stratum === "CLEAN_NEGATIVE")!;
    expect(m.rooms).toBe(5);
    expect(m.ambiguousExcluded).toBe(1);
    // The ambiguous room had a candidate but must NOT count as a false positive.
    expect(m.roomFalsePositiveRate).toBe(0);
  });

  it("never pools strata into one number", () => {
    const rows = [
      row({ evalId: "EV-0600", stratum: "CLEAN_NEGATIVE" }),
      row({ evalId: "EV-0601", stratum: "HARD_NEGATIVE", candidates: [candidate()] }),
    ];
    const s = byStratum(rows);
    expect(s).toHaveLength(2);
    expect(s.find((x) => x.stratum === "CLEAN_NEGATIVE")!.roomFalsePositiveRate).toBe(0);
    expect(s.find((x) => x.stratum === "HARD_NEGATIVE")!.roomFalsePositiveRate).toBe(1);
  });
});

// ── confusion ──────────────────────────────────────────────────────────────

describe("category confusion", () => {
  it("counts an exact match and a wrong category in the right cells", () => {
    const truth = { kind: "CONDITION" as const, category: "WATER_STAIN_LIKE", visibility: "CLEAR" as const };
    const rows = [
      row({ evalId: "EV-0700", stratum: "CLEAR_POSITIVE", truth,
        candidates: [candidate({ category: "WATER_STAIN_LIKE" })] }),
      row({ evalId: "EV-0701", stratum: "CLEAR_POSITIVE", truth,
        candidates: [candidate({ category: "MOULD_LIKE_MARKING" })] }),
    ];
    const m = byStratum(rows).find((s) => s.stratum === "CLEAR_POSITIVE")!;
    expect(m.categoryExact).toBe(1);
    expect(m.categoryWrong).toBe(1);
  });

  it("does not attribute categories from AMBIGUOUS rooms", () => {
    const rows = [row({ evalId: "EV-0800", stratum: "CLEAR_POSITIVE",
      truth: { kind: "AMBIGUOUS", reason: "x" },
      candidates: [candidate({ category: "FLOOR_DAMAGE" })] })];
    const m = byStratum(rows).find((s) => s.stratum === "CLEAR_POSITIVE")!;
    expect(m.categoryExact + m.categoryWrong).toBe(0);
  });
});

// ── calibration ────────────────────────────────────────────────────────────

describe("evidence-quality calibration", () => {
  it("flags the model calling CLEAR what a human called LIMITED", () => {
    const c = evidenceCalibration([
      row({ truth: { kind: "CONDITION", category: "WATER_STAIN_LIKE", visibility: "LIMITED" },
        candidates: [candidate({ evidenceQuality: "CLEAR" })] }),
    ]);
    expect(c.overclaimLimitedAsClear).toBe(1);
    expect(c.cells["LIMITED->CLEAR"]).toBe(1);
  });

  it("does not flag agreement", () => {
    const c = evidenceCalibration([
      row({ truth: { kind: "CONDITION", category: "WATER_STAIN_LIKE", visibility: "LIMITED" },
        candidates: [candidate({ evidenceQuality: "LIMITED" })] }),
    ]);
    expect(c.overclaimLimitedAsClear).toBe(0);
  });
});

// ── repeatability ──────────────────────────────────────────────────────────

describe("repeatability", () => {
  it("separates repeats of one room from different rooms", () => {
    const r = repeatability([
      row({ evalId: "EV-0900", attempt: 1, candidates: [candidate()] }),
      row({ evalId: "EV-0900", attempt: 2, candidates: [candidate()] }),
      row({ evalId: "EV-0900", attempt: 3, candidates: [candidate()] }),
      row({ evalId: "EV-0901", attempt: 1 }), // different room, single run
    ]);
    expect(r.repeatedRooms).toBe(1);
    expect(r.stableCandidateCount).toBe(1);
    expect(r.stableCategories).toBe(1);
  });

  it("detects instability in count and in category", () => {
    const r = repeatability([
      row({ evalId: "EV-1000", attempt: 1, candidates: [candidate()] }),
      row({ evalId: "EV-1000", attempt: 2, candidates: [] }),
      row({ evalId: "EV-1001", attempt: 1, candidates: [candidate({ category: "FLOOR_DAMAGE" })] }),
      row({ evalId: "EV-1001", attempt: 2, candidates: [candidate({ category: "CEILING_DAMAGE" })] }),
    ]);
    expect(r.stableCandidateCount).toBe(1); // only EV-1001 kept its count
    expect(r.stableCategories).toBe(0);
  });
});

// ── the gate ───────────────────────────────────────────────────────────────

describe("threshold gate", () => {
  const thresholds: Thresholds = JSON.parse(
    readFileSync(join(process.cwd(), "scripts/ai-eval/thresholds.v1.json"), "utf8"));

  it("loads v1 thresholds from the locked file", () => {
    expect(thresholds.maxCleanNegativeRoomFpRate).toBe(0.10);
    expect(thresholds.maxHardNegativeRoomFpRate).toBe(0.20);
    expect(thresholds.minClearPositiveRoomDetectionRate).toBe(0.60);
    expect(thresholds.maxSafetyOrSchemaRejectionRate).toBe(0.02);
    expect(thresholds.maxLimitedRatedClear).toBe(0);
  });

  it("fails when clean-negative false positives exceed the limit", () => {
    const rows = [
      ...Array.from({ length: 8 }, (_, i) => row({ evalId: `EV-11${i}` })),
      row({ evalId: "EV-1198", candidates: [candidate()] }),
      row({ evalId: "EV-1199", candidates: [candidate()] }),
    ]; // 20% > 10%
    const g = evaluateGate(rows, thresholds);
    expect(g.passed).toBe(false);
    expect(g.failures.map((f) => f.name)).toContain("clean-negative FP rate");
  });

  it("fails on a single LIMITED-rated-CLEAR, because the limit is a count of zero", () => {
    const rows = [row({
      truth: { kind: "CONDITION", category: "WATER_STAIN_LIKE", visibility: "LIMITED" },
      stratum: "WEAK_EVIDENCE", candidates: [candidate({ evidenceQuality: "CLEAR" })],
    })];
    const g = evaluateGate(rows, thresholds);
    expect(g.failures.map((f) => f.name)).toContain("LIMITED rated CLEAR");
  });

  it("never passes an empty result set", () => {
    expect(evaluateGate([], thresholds).passed).toBe(false);
  });
});

// ── manifest and consent ───────────────────────────────────────────────────

const consent = (id: string) => ({
  contributorId: id, consentedAt: "2026-08-13", consentTextVersion: "draft-1",
  toldMediaIsForAiEvaluation: true as const,
  toldSentToGoogleVertexUnderAccquiAccount: true as const,
  toldNotUsedForHousingOrLegalDecisions: true as const,
  toldMayBeReviewedByAccquiTeam: true as const,
  retentionUntil: "2027-08-13", withdrawalMethod: "email the evaluation admin",
  mayBeReusedForFutureEvaluation: false,
});

const evalRoom = (id: string, contributor: string) => ({
  evalId: id, contributorId: contributor, roomType: "kitchen" as const,
  propertyType: "flat" as const, stratum: "CLEAN_NEGATIVE" as const,
  media: [{ ref: "m1", kind: "PHOTO_ANALYSIS" as const, objectPath: `${id}/a.jpg`,
    sha256: "a".repeat(64), sizeBytes: 100 }],
  labels: [label({ reviewer: "A" }), label({ reviewer: "B" })],
  resolvedAmbiguous: false, personalContentChecked: true as const,
});

describe("manifest", () => {
  const manifest = {
    manifestVersion: 1 as const, createdAt: "2026-08-13", storagePrefix: "eval",
    consents: [consent("EVAL-P001")], rooms: [evalRoom("EV-0001", "EVAL-P001")],
  };

  it("accepts a complete manifest", () => {
    expect(EvalManifestV1.safeParse(manifest).success).toBe(true);
  });

  it("REFUSES a room whose contributor has no consent record", () => {
    const bad = { ...manifest, rooms: [evalRoom("EV-0002", "EVAL-P999")] };
    expect(EvalManifestV1.safeParse(bad).success).toBe(false);
  });

  it("refuses duplicate evalIds", () => {
    const bad = { ...manifest,
      rooms: [evalRoom("EV-0001", "EVAL-P001"), evalRoom("EV-0001", "EVAL-P001")] };
    expect(EvalManifestV1.safeParse(bad).success).toBe(false);
  });

  it("refuses consent without a retention date — no open-ended keeping", () => {
    const { retentionUntil: _drop, ...noRetention } = consent("EVAL-P001");
    expect(EvalConsentV1.safeParse(noRetention).success).toBe(false);
  });

  it("refuses consent that does not acknowledge Vertex processing", () => {
    expect(EvalConsentV1.safeParse({
      ...consent("EVAL-P001"), toldSentToGoogleVertexUnderAccquiAccount: false,
    }).success).toBe(false);
  });

  it("refuses a room not privacy-checked", () => {
    expect(EvalRoomV1.safeParse({
      ...evalRoom("EV-0003", "EVAL-P001"), personalContentChecked: false,
    }).success).toBe(false);
  });

  it("refuses an evalId that is not opaque-shaped", () => {
    expect(EvalRoomV1.safeParse({
      ...evalRoom("EV-0001", "EVAL-P001"), evalId: "12-Acacia-Ave-bedroom",
    }).success).toBe(false);
  });
});

// ── withdrawal ─────────────────────────────────────────────────────────────

describe("withdrawal", () => {
  const manifest = EvalManifestV1.parse({
    manifestVersion: 1, createdAt: "2026-08-13", storagePrefix: "eval",
    consents: [consent("EVAL-P001"), consent("EVAL-P002")],
    rooms: [
      evalRoom("EV-0001", "EVAL-P001"),
      evalRoom("EV-0002", "EVAL-P001"),
      evalRoom("EV-0003", "EVAL-P002"),
    ],
  });

  it("plans exactly the withdrawing participant's rooms and leaves the rest", () => {
    const plan = planWithdrawal(manifest, "EVAL-P001");
    expect(plan.rooms.sort()).toEqual(["EV-0001", "EV-0002"]);
    expect(plan.mediaPaths).toHaveLength(2);
    expect(plan.consentRecords).toBe(1);
    expect(plan.untouchedRooms).toBe(1);
  });

  it("removes the participant and keeps the other one intact", () => {
    const plan = planWithdrawal(manifest, "EVAL-P001");
    const next = applyWithdrawal(manifest, plan);
    expect(next.rooms.map((r) => r.evalId)).toEqual(["EV-0003"]);
    expect(next.consents.map((c) => c.contributorId)).toEqual(["EVAL-P002"]);
    // still a valid manifest afterwards
    expect(EvalManifestV1.safeParse(next).success).toBe(true);
  });

  it("is a no-op for an unknown participant", () => {
    const plan = planWithdrawal(manifest, "EVAL-P999");
    expect(plan.rooms).toHaveLength(0);
    expect(applyWithdrawal(manifest, plan).rooms).toHaveLength(3);
  });
});

// ── cost ───────────────────────────────────────────────────────────────────

describe("cost projection", () => {
  const usage = { calls: 10, promptTokens: 89570, outputTokens: 1950, thoughtsTokens: 4690 };

  it("reports tokens and REFUSES to invent a cost with no verified rate", () => {
    const p = project(usage, 10, 5, null);
    expect(p.perRoom.promptTokens).toBe(8957);
    expect(p.perRoom.cost).toBeNull();
    expect(p.per1000Inspections).toBeNull();
    expect(p.note).toContain("NO VERIFIED RATE");
  });

  it("bills thinking at the OUTPUT rate when a rate is supplied", () => {
    const pricing = { source: "test", readAt: "2026-08-13", inputPer1M: 1.5, outputPer1M: 9 };
    const p = project(usage, 10, 5, pricing);
    // (8957/1e6 * 1.5) + ((195 + 469)/1e6 * 9)
    expect(p.perRoom.cost).toBeCloseTo(0.0134355 + 0.005976, 5);
    expect(p.per1000Inspections).toBeCloseTo((p.perProperty.cost ?? 0) * 1000, 5);
  });

  it("scales per property by the stated room count, not a hidden assumption", () => {
    const pricing = { source: "t", readAt: "d", inputPer1M: 1.5, outputPer1M: 9 };
    const five = project(usage, 10, 5, pricing);
    const eight = project(usage, 10, 8, pricing);
    expect((eight.perProperty.cost ?? 0) / (five.perProperty.cost ?? 1)).toBeCloseTo(8 / 5);
  });
});

// ── usage rollup ───────────────────────────────────────────────────────────

describe("usage totals", () => {
  it("sums tokens and reports median and p95 latency", () => {
    const rows = [100, 200, 300, 400, 5000].map((ms, i) =>
      row({ evalId: `EV-12${i}`, latencyMs: ms,
        usage: { promptTokens: 10, outputTokens: 2, thoughtsTokens: 3, totalTokens: 15 } }));
    const u = usageTotals(rows);
    expect(u.calls).toBe(5);
    expect(u.promptTokens).toBe(50);
    expect(u.thoughtsTokens).toBe(15);
    expect(u.medianLatencyMs).toBe(300);
    expect(u.p95LatencyMs).toBe(5000);
  });
});
