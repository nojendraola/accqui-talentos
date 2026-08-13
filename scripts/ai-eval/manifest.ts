// The evaluation manifest: ground truth, consent, and nothing from production.
//
// ── WHY THIS LIVES OUTSIDE THE EVIDENCE DOMAIN ─────────────────────────────
// Benchmark truth must never enter `property_media`, `property_ai_runs` or
// `property_findings`. Those tables record what a RENTER documented about their
// own home; a column meaning "the correct answer" has no place in them, and a
// label written for evaluation would be indistinguishable from a finding
// somebody made. So the dataset is a manifest plus a separate storage prefix,
// and the evaluation runner writes to a JSONL artifact rather than the database.
//
// ── AND WHY CONSENT IS A REQUIRED FIELD, NOT A README ──────────────────────
// A room cannot enter the set without a consent record naming what the
// contributor agreed to. Making it a schema requirement is the only version of
// that rule which survives someone being in a hurry.

import { z } from "zod";
import { AI_CATEGORIES } from "@/lib/property/ai/taxonomy";

export const EVAL_MANIFEST_VERSION = 1;

/**
 * What a contributor actually agreed to. Recorded per contributor, referenced
 * per room. Every field is something a person had to be told.
 */
export const EvalConsentV1 = z
  .object({
    contributorId: z.string().min(1).max(64),
    /** ISO date the consent was given. */
    consentedAt: z.string().min(10),
    /** The exact wording shown, or a versioned reference to it. */
    consentTextVersion: z.string().min(1).max(40),
    toldMediaIsForAiEvaluation: z.literal(true),
    toldSentToGoogleVertexUnderAccquiAccount: z.literal(true),
    toldNotUsedForHousingOrLegalDecisions: z.literal(true),
    toldMayBeReviewedByAccquiTeam: z.literal(true),
    /** Explicit end date. "Indefinitely, because it may be useful" is refused. */
    retentionUntil: z.string().min(10),
    withdrawalMethod: z.string().min(1).max(200),
    mayBeReusedForFutureEvaluation: z.boolean(),
  })
  .strict();

export type EvalConsent = z.infer<typeof EvalConsentV1>;

export const EVAL_ROOM_TYPES = [
  "bedroom", "bathroom", "kitchen", "living_room", "hallway", "other",
] as const;

export const EVAL_PROPERTY_TYPES = [
  "student_accommodation", "hmo", "flat", "terraced", "semi_detached", "detached", "other",
] as const;

/**
 * One human label. Two reviewers label independently; disagreement becomes
 * AMBIGUOUS rather than a coin-flip truth.
 *
 * `visuallySupportable` is the honesty valve: a reviewer who knows there is damp
 * because they live there, but cannot see it in the frame, must say so. Ground
 * truth here is what the IMAGE supports, not what is true about the building.
 */
export const EvalLabelV1 = z
  .object({
    reviewer: z.string().min(1).max(40),
    /** null means NO CONDITION — the negatives are the point of the exercise. */
    category: z.enum(AI_CATEGORIES).nullable(),
    locationHint: z.string().max(160).nullable(),
    humanVisibility: z.enum(["LIMITED", "USABLE", "CLEAR"]),
    visuallySupportable: z.boolean(),
    ambiguous: z.boolean(),
    notes: z.string().max(500).optional(),
  })
  .strict();

export type EvalLabel = z.infer<typeof EvalLabelV1>;

export const EvalMediaV1 = z
  .object({
    ref: z.string().regex(/^m[1-9][0-9]?$/),
    kind: z.enum(["PHOTO_ANALYSIS", "VIDEO_ANALYSIS"]),
    /** Path inside the EVALUATION storage prefix. Never a property_media path. */
    objectPath: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    sizeBytes: z.number().int().positive(),
  })
  .strict();

/**
 * `stratum` is what stops the headline number being meaningless. A set that is
 * 90% clear positives will report wonderful recall and tell you nothing about
 * whether renters get spammed; hard negatives and weak evidence are scored and
 * reported separately for exactly that reason.
 */
export const EVAL_STRATA = [
  "CLEAN_NEGATIVE",    // nothing to find
  "HARD_NEGATIVE",     // shadow, grain, grout, reflection — designed to bait
  "CLEAR_POSITIVE",    // an unmistakable visible condition
  "WEAK_EVIDENCE",     // real condition, poor imagery
  "VIDEO_BRIEF",       // condition visible for a moment
  "VIDEO_CONTINUOUS",
  "VIDEO_CLEAN",
] as const;

export const EvalRoomV1 = z
  .object({
    /** Stable, non-identifying. Used in every report instead of media. */
    evalId: z.string().regex(/^EV-[0-9]{4}$/),
    contributorId: z.string().min(1).max(64),
    roomType: z.enum(EVAL_ROOM_TYPES),
    propertyType: z.enum(EVAL_PROPERTY_TYPES),
    stratum: z.enum(EVAL_STRATA),
    media: z.array(EvalMediaV1).min(1).max(6),
    labels: z.array(EvalLabelV1).min(1),
    /** Set when reviewers disagreed. Scored separately, never forced. */
    resolvedAmbiguous: z.boolean(),
    personalContentChecked: z.literal(true),
  })
  .strict();

export type EvalRoom = z.infer<typeof EvalRoomV1>;

export const EvalManifestV1 = z
  .object({
    manifestVersion: z.literal(EVAL_MANIFEST_VERSION),
    createdAt: z.string().min(10),
    storagePrefix: z.string().min(1),
    consents: z.array(EvalConsentV1).min(1),
    rooms: z.array(EvalRoomV1).min(1),
  })
  .strict()
  .superRefine((m, ctx) => {
    const known = new Set(m.consents.map((c) => c.contributorId));
    for (const room of m.rooms) {
      if (!known.has(room.contributorId)) {
        ctx.addIssue({
          code: "custom",
          message: `room ${room.evalId} has no consent record for ${room.contributorId}`,
        });
      }
    }
    const ids = m.rooms.map((r) => r.evalId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "duplicate evalId" });
    }
  });

export type EvalManifest = z.infer<typeof EvalManifestV1>;

/**
 * Reduce two independent labels to one truth, or refuse to.
 *
 * Gemini is deliberately not consulted. Using the system under test to settle
 * what the right answer is would make every subsequent number circular.
 */
export function groundTruth(labels: readonly EvalLabel[]):
  | { kind: "NO_CONDITION"; visibility: EvalLabel["humanVisibility"] }
  | { kind: "CONDITION"; category: string; visibility: EvalLabel["humanVisibility"] }
  | { kind: "AMBIGUOUS"; reason: string } {
  if (labels.some((l) => l.ambiguous)) {
    return { kind: "AMBIGUOUS", reason: "a reviewer marked it ambiguous" };
  }
  if (labels.length === 1) {
    const [only] = labels;
    return only.category === null
      ? { kind: "NO_CONDITION", visibility: only.humanVisibility }
      : { kind: "CONDITION", category: only.category, visibility: only.humanVisibility };
  }
  const cats = new Set(labels.map((l) => l.category));
  if (cats.size > 1) {
    return { kind: "AMBIGUOUS", reason: "reviewers disagreed on category or presence" };
  }
  const [category] = [...cats];
  // A condition nobody can see in the frame is not visual ground truth.
  if (category !== null && !labels.every((l) => l.visuallySupportable)) {
    return { kind: "AMBIGUOUS", reason: "not visually supportable for all reviewers" };
  }
  const visibility = labels.map((l) => l.humanVisibility)
    .sort((a, b) => ["LIMITED", "USABLE", "CLEAR"].indexOf(a) - ["LIMITED", "USABLE", "CLEAR"].indexOf(b))[0];
  return category === null
    ? { kind: "NO_CONDITION", visibility }
    : { kind: "CONDITION", category, visibility };
}
