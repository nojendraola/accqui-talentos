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
