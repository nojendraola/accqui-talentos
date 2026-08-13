// The deterministic layer between a model and a renter. Fails closed.
//
// ── THREE LAYERS, AND THE PROMPT IS THE WEAKEST ────────────────────────────
//   1. the provider instruction  — necessary, insufficient, unverifiable
//   2. THIS                      — mechanical, testable, and the one that decides
//   3. human confirmation        — nothing becomes a finding without a renter
//
// A model asked politely to be cautious is still a model. This layer is what
// makes cautious wording a property of the system rather than a hope.

import {
  AnalysisResponseV1,
  MAX_OBSERVATIONS_PER_RUN,
  type AnalysisResponse,
  type CandidateObservation,
} from "./contracts";
import { findForbiddenLanguage } from "./policy/forbidden";
import { isAiCategory } from "./taxonomy";
import type { AiErrorCode } from "./types";

export type SafetyRejection = { code: AiErrorCode; reason: string };

export type ValidatedOutput =
  | { ok: true; observations: readonly CandidateObservation[] }
  | { ok: false; rejection: SafetyRejection };

/** Whitespace only. Never wording. */
function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Validate a provider response against every rule, atomically.
 *
 * ── WHOLE-RESULT ATOMICITY ─────────────────────────────────────────────────
 * If ANY candidate fails, the whole run fails and ZERO observations persist.
 * Keeping the "good" ones from a response that broke the contract would mean
 * trusting the judgement of a producer that just demonstrated it does not follow
 * the contract.
 *
 * ── FAIL CLOSED, NEVER REWRITE ─────────────────────────────────────────────
 * Forbidden language rejects. It is not softened. Rewriting "confirmed black
 * mould" into house style would produce a sentence no layer authored and then
 * invite a renter to adopt it as their own assertion.
 */
export function validateProviderOutput(
  raw: unknown,
  allowedMediaRefs: readonly string[],
): ValidatedOutput {
  const parsed = AnalysisResponseV1.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, rejection: { code: "OUTPUT_INVALID", reason: "response failed the schema" } };
  }
  const response: AnalysisResponse = parsed.data;

  if (response.observations.length > MAX_OBSERVATIONS_PER_RUN) {
    return { ok: false, rejection: { code: "OUTPUT_INVALID", reason: "too many observations" } };
  }

  const allowed = new Set(allowedMediaRefs);
  const seenCandidateRefs = new Set<string>();
  const out: CandidateObservation[] = [];

  for (const candidate of response.observations) {
    if (seenCandidateRefs.has(candidate.candidate_ref)) {
      return { ok: false, rejection: { code: "OUTPUT_INVALID", reason: "duplicate candidate_ref" } };
    }
    seenCandidateRefs.add(candidate.candidate_ref);

    // Refs resolve ONLY against this run's input set. A ref that was never sent
    // is how model output — or text injected via a photographed note — would
    // otherwise reach a row it was never given.
    const refs = new Set(candidate.source_media_refs);
    if (refs.size !== candidate.source_media_refs.length) {
      return { ok: false, rejection: { code: "OUTPUT_INVALID", reason: "duplicate source ref" } };
    }
    for (const ref of candidate.source_media_refs) {
      if (!allowed.has(ref)) {
        return { ok: false, rejection: { code: "OUTPUT_INVALID", reason: "unknown source ref" } };
      }
    }

    if (!isAiCategory(candidate.category)) {
      return { ok: false, rejection: { code: "OUTPUT_INVALID", reason: "category outside the taxonomy" } };
    }

    const description = normalise(candidate.description);
    if (description.length < 8) {
      return { ok: false, rejection: { code: "OUTPUT_INVALID", reason: "description too short" } };
    }
    const location = candidate.location_description === null
      ? null
      : normalise(candidate.location_description) || null;

    for (const text of [description, location ?? ""]) {
      const hit = findForbiddenLanguage(text);
      if (hit) {
        return { ok: false, rejection: { code: "SAFETY_REJECTED", reason: hit.rule } };
      }
    }

    out.push({ ...candidate, description, location_description: location });
  }

  return { ok: true, observations: out };
}

/**
 * How urgently to present a candidate. DETERMINISTIC — the model plays no part.
 *
 * A model-authored urgency dial is the wrong place for that decision: it would
 * let a confident hallucination raise the temperature of the UI. There is no
 * CRITICAL, DANGEROUS or UNSAFE band, because nothing here can establish those.
 */
export function deriveObservationUrgency(
  category: string,
  evidenceQuality: string,
): "LOW" | "MEDIUM" | "NEEDS_ATTENTION" {
  const attentionWorthy = new Set([
    "MOULD_LIKE_MARKING",
    "MOISTURE_OR_DAMP_LIKE_MARKING",
    "WATER_STAIN_LIKE",
    "CEILING_DAMAGE",
  ]);
  if (attentionWorthy.has(category) && evidenceQuality === "CLEAR") return "NEEDS_ATTENTION";
  if (attentionWorthy.has(category)) return "MEDIUM";
  return evidenceQuality === "LIMITED" ? "LOW" : "MEDIUM";
}
