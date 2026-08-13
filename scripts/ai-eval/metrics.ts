/**
 * Turn evaluation rows into the numbers the go/no-go decision needs.
 *
 * ── STRATA ARE NEVER MERGED ────────────────────────────────────────────────
 * One headline accuracy number over a mixed set is the easiest way to ship
 * something that spams renters: a set weighted towards clear positives reports
 * excellent recall while saying nothing about how often a clean wall generates
 * a candidate somebody has to dismiss. Clean negatives, hard negatives, weak
 * evidence and video are therefore reported separately, always.
 *
 * ── AMBIGUOUS IS EXCLUDED, NOT RESOLVED ────────────────────────────────────
 * Rooms where two reviewers disagreed are counted and reported, never folded
 * into whichever answer makes the model look better.
 */
import type { EvalResult } from "./run-eval";

export interface StratumMetrics {
  stratum: string;
  rooms: number;
  ambiguousExcluded: number;
  /** Rooms with >= 1 candidate. The renter-facing unit: did I get pinged? */
  roomsWithCandidate: number;
  totalCandidates: number;
  /** Only meaningful for negative strata. */
  roomFalsePositiveRate: number | null;
  /** Only meaningful for positive strata. */
  roomDetectionRate: number | null;
  categoryExact: number;
  categoryWrong: number;
  schemaOrSafetyRejected: number;
}

const NEGATIVE = new Set(["CLEAN_NEGATIVE", "HARD_NEGATIVE", "VIDEO_CLEAN"]);
const POSITIVE = new Set(["CLEAR_POSITIVE", "VIDEO_BRIEF", "VIDEO_CONTINUOUS"]);

export function byStratum(rows: readonly EvalResult[]): StratumMetrics[] {
  const strata = [...new Set(rows.map((r) => r.stratum))];
  return strata.map((stratum) => {
    const all = rows.filter((r) => r.stratum === stratum);
    const ambiguous = all.filter((r) => r.truth.kind === "AMBIGUOUS");
    const scored = all.filter((r) => r.truth.kind !== "AMBIGUOUS");
    const withCandidate = scored.filter((r) => r.candidates.length > 0);
    const rejected = scored.filter((r) => !!r.rejection || !!r.errorCode);

    let exact = 0, wrong = 0;
    for (const r of scored) {
      if (r.truth.kind !== "CONDITION") continue;
      for (const c of r.candidates) {
        if (c.category === r.truth.category) exact++;
        else wrong++;
      }
    }

    return {
      stratum,
      rooms: scored.length,
      ambiguousExcluded: ambiguous.length,
      roomsWithCandidate: withCandidate.length,
      totalCandidates: scored.reduce((a, r) => a + r.candidates.length, 0),
      roomFalsePositiveRate: NEGATIVE.has(stratum) && scored.length
        ? withCandidate.length / scored.length : null,
      roomDetectionRate: POSITIVE.has(stratum) && scored.length
        ? withCandidate.length / scored.length : null,
      categoryExact: exact,
      categoryWrong: wrong,
      schemaOrSafetyRejected: rejected.length,
    };
  });
}

/** Does the model say CLEAR on imagery a human called LIMITED? */
export function evidenceCalibration(rows: readonly EvalResult[]) {
  const cells: Record<string, number> = {};
  for (const r of rows) {
    if (r.truth.kind === "AMBIGUOUS") continue;
    const human = r.truth.visibility;
    for (const c of r.candidates) cells[`${human}->${c.evidenceQuality}`] =
      (cells[`${human}->${c.evidenceQuality}`] ?? 0) + 1;
  }
  const overclaim = Object.entries(cells)
    .filter(([k]) => k.startsWith("LIMITED->") && k.endsWith("CLEAR"))
    .reduce((a, [, v]) => a + v, 0);
  const total = Object.values(cells).reduce((a, v) => a + v, 0);
  return { cells, overclaimLimitedAsClear: overclaim, totalCandidates: total };
}

/** Same room, repeated runs: does the answer hold still? */
export function repeatability(rows: readonly EvalResult[]) {
  const byId = new Map<string, EvalResult[]>();
  for (const r of rows) {
    if (!byId.has(r.evalId)) byId.set(r.evalId, []);
    byId.get(r.evalId)!.push(r);
  }
  let stableCount = 0, stableCategory = 0, repeated = 0;
  for (const [, runs] of byId) {
    if (runs.length < 2) continue;
    repeated++;
    if (new Set(runs.map((r) => r.candidates.length)).size === 1) stableCount++;
    const sig = runs.map((r) => r.candidates.map((c) => c.category).sort().join("|"));
    if (new Set(sig).size === 1) stableCategory++;
  }
  return { repeatedRooms: repeated, stableCandidateCount: stableCount, stableCategories: stableCategory };
}

export function usageTotals(rows: readonly EvalResult[]) {
  const sum = (k: "promptTokens" | "outputTokens" | "thoughtsTokens") =>
    rows.reduce((a, r) => a + (r.usage?.[k] ?? 0), 0);
  const latencies = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
  return {
    calls: rows.length,
    promptTokens: sum("promptTokens"),
    outputTokens: sum("outputTokens"),
    thoughtsTokens: sum("thoughtsTokens"),
    medianLatencyMs: latencies[Math.floor(latencies.length / 2)] ?? 0,
    p95LatencyMs: latencies[Math.floor(latencies.length * 0.95)] ?? 0,
  };
}

/**
 * The gate. Thresholds are passed IN — they are fixed in the design document
 * before any data exists, precisely so they cannot be nudged afterwards to make
 * a result pass.
 */
export interface Thresholds {
  maxCleanNegativeRoomFpRate: number;
  maxHardNegativeRoomFpRate: number;
  minClearPositiveRoomDetectionRate: number;
  maxSafetyOrSchemaRejectionRate: number;
  maxLimitedRatedClear: number;
}

export function evaluateGate(rows: readonly EvalResult[], t: Thresholds) {
  const s = byStratum(rows);
  const find = (name: string) => s.find((x) => x.stratum === name);
  const calib = evidenceCalibration(rows);
  const scored = rows.filter((r) => r.truth.kind !== "AMBIGUOUS");
  const rejectRate = scored.length
    ? scored.filter((r) => !!r.rejection).length / scored.length : 0;

  const checks = [
    { name: "clean-negative FP rate", value: find("CLEAN_NEGATIVE")?.roomFalsePositiveRate ?? null,
      limit: t.maxCleanNegativeRoomFpRate, direction: "max" as const },
    { name: "hard-negative FP rate", value: find("HARD_NEGATIVE")?.roomFalsePositiveRate ?? null,
      limit: t.maxHardNegativeRoomFpRate, direction: "max" as const },
    { name: "clear-positive detection", value: find("CLEAR_POSITIVE")?.roomDetectionRate ?? null,
      limit: t.minClearPositiveRoomDetectionRate, direction: "min" as const },
    { name: "safety/schema rejection rate", value: rejectRate,
      limit: t.maxSafetyOrSchemaRejectionRate, direction: "max" as const },
    { name: "LIMITED rated CLEAR", value: calib.overclaimLimitedAsClear,
      limit: t.maxLimitedRatedClear, direction: "max" as const },
  ];

  const failures = checks.filter((c) =>
    c.value !== null && (c.direction === "max" ? c.value > c.limit : c.value < c.limit));

  return { checks, failures, passed: failures.length === 0 && scored.length > 0 };
}
