// The deterministic identity of one analysis request.
//
// Same semantic context + same contracts = same fingerprint = at most one
// billable run. A browser refresh, a re-minted signed URL or a new run UUID must
// all leave it unchanged; a different photo, a different model version or a
// changed prompt contract must all change it.

import { createHash } from "node:crypto";

export interface FingerprintInput {
  /** Distinguishes Sarah's shared-kitchen run from Ola's. */
  principalKey: string;
  analyzer: string;
  provider: string;
  model: string;
  modelVersion: string;
  promptContractVersion: number;
  taxonomyVersion: number;
  contextContractVersion: number;
  processingContractVersion: number;
  /** SHA-256 of each selected ORIGINAL, in selection order. */
  mediaHashes: readonly string[];
}

/**
 * Hash the semantics, nothing else.
 *
 * Note what is absent by construction: there is no parameter through which a
 * signed URL, an access token, a timestamp, a run id or a request id could
 * arrive. That is the guarantee, and it is structural rather than a rule someone
 * has to remember.
 *
 * Media hashes are sorted so that re-ordering the same evidence does not look
 * like different evidence.
 */
export function computeInputFingerprint(input: FingerprintInput): string {
  const parts = [
    "v1",
    input.principalKey,
    input.analyzer,
    input.provider,
    input.model,
    input.modelVersion,
    String(input.promptContractVersion),
    String(input.taxonomyVersion),
    String(input.contextContractVersion),
    String(input.processingContractVersion),
    [...input.mediaHashes].sort().join(","),
  ];
  return createHash("sha256").update(parts.join("|")).digest("hex");
}

/** One observation, reduced to the part of it that is a RESULT. */
export interface ResultObservation {
  category: string;
  description: string;
  locationDescription: string | null;
  confidenceBand: string;
  evidenceQuality: string;
  /** ORIGINAL media ids — never `m1`, which is a run-local alias. */
  sourceMediaIds: readonly string[];
}

/**
 * The deterministic identity of one analysis RESULT.
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 * Replay detection compared observation COUNT. A delivery retry and a
 * completely different five-observation result were therefore the same thing:
 * the second one returned 200 `replayed: true` and committed truth was reported
 * as agreeing with something it had never seen. Count is not identity.
 *
 * ── WHAT IS AND IS NOT IN IT ───────────────────────────────────────────────
 * Only what a renter would recognise as the answer: the category, the wording,
 * where it is, how confident, how good the evidence, and which photographs it
 * cites. Absent by construction — there is no parameter for them — are the
 * observation id, timestamps, review status, reviewer, the provider request id,
 * the worker version, the finish reason, and any signed URL. Two deliveries of
 * the same answer differ in all of those and are the same result.
 *
 * Source media are ORIGINAL ids rather than `m1…m6`: the label is an alias
 * assigned per run, the id is the photograph.
 *
 * Per-observation digests are SORTED before joining, so a model that emits the
 * same findings in a different order has not produced a different result. The
 * count is included so an empty result and a dropped observation cannot alias.
 */
export function computeResultFingerprint(
  observations: readonly ResultObservation[],
): string {
  // U+001F is a unit separator: it cannot occur in validated renter-facing
  // text, which `|` and `~` can.
  const SEP = "";
  const digests = observations
    .map((o) =>
      createHash("sha256")
        .update(
          [
            o.category,
            // Whitespace-normalised so a re-delivery that differs only in
            // wrapping is not a conflict. Nothing else about the wording moves.
            o.description.trim().replace(/\s+/g, " "),
            (o.locationDescription ?? "").trim().replace(/\s+/g, " "),
            o.confidenceBand,
            o.evidenceQuality,
            [...o.sourceMediaIds].sort().join(","),
          ].join(SEP),
        )
        .digest("hex"),
    )
    .sort();

  return createHash("sha256")
    .update(["r1", String(observations.length), digests.join(",")].join("|"))
    .digest("hex");
}
