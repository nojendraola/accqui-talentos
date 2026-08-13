// Deterministic media processing — configuration and pure helpers.
//
// Processing is ENRICHMENT, never a precondition for evidence. If Google Cloud
// is unreachable, the flag is off, or the dispatcher credential is missing, a
// walkthrough still becomes a READY original with its SHA-256 intact. Only the
// poster and the analysis copy are delayed. That property is the whole reason
// Supabase remains the truth boundary.

import { PROPERTY_EVIDENCE_BUCKET, isUuid } from "../media";

/**
 * The contract the application and the worker must agree on.
 *
 * Pinned onto the job, the dispatch payload, the callback and every derivative
 * row. A future settings change is a NEW version, not an edit — which is what
 * lets a v2 poster coexist with a v1 poster instead of silently replacing it.
 */
export const MEDIA_PROCESSING_CONTRACT_VERSION = 1;

export const MEDIA_PROCESSING_FLAG_ENV = "PROPERTY_MEDIA_PROCESSING_ENABLED";

/**
 * Off by default. Cloud Run can be deployed and exercised while renters see
 * nothing, and an outage on Google's side must never reach evidence capture.
 */
export function isMediaProcessingEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env[MEDIA_PROCESSING_FLAG_ENV] === "true";
}

export const MEDIA_PROCESSING_MAX_ATTEMPTS = 3;

/**
 * How long the worker's signed capabilities live.
 *
 * Must cover a cold start, a 100 MB download, ffprobe, two FFmpeg passes, two
 * uploads and the callback — while staying far away from a link that outlives
 * the job it was minted for.
 */
export const MEDIA_PROCESSING_SIGNED_TTL_SECONDS = 25 * 60;

/** A job with no callback by this point is presumed lost and becomes retryable. */
export const MEDIA_PROCESSING_JOB_DEADLINE_SECONDS = 30 * 60;

export const DERIVATIVE_TYPES = ["POSTER", "ANALYSIS_VIDEO"] as const;
export type DerivativeType = (typeof DERIVATIVE_TYPES)[number];

/**
 * Errors worth another attempt versus errors that will fail identically forever.
 *
 * Retrying a corrupt file three times buys nothing and spends compute on a
 * conclusion we already have.
 */
const TRANSIENT_ERRORS = new Set([
  "INPUT_DOWNLOAD_FAILED",
  "OUTPUT_UPLOAD_FAILED",
  "CALLBACK_FAILED",
  "TIMEOUT",
  "DISPATCH_FAILED",
]);

export function isRetryableError(code: string | null | undefined): boolean {
  return typeof code === "string" && TRANSIENT_ERRORS.has(code);
}

export function nextAttemptDelaySeconds(attemptCount: number): number {
  // Gentle backoff; the workload is bounded and there is no thundering herd.
  return Math.min(15 * 60, 60 * Math.max(1, attemptCount) ** 2);
}

/**
 * Derivative object keys. SERVER-CHOSEN, contract-versioned, and never taken
 * from the worker — the callback's paths are compared against these, so a worker
 * cannot redirect output at another media item's key.
 */
export function derivativeObjectPath(
  input: { propertyId: string; inspectionId: string; mediaId: string },
  type: DerivativeType,
  contractVersion: number = MEDIA_PROCESSING_CONTRACT_VERSION,
): string {
  if (!isUuid(input.propertyId) || !isUuid(input.inspectionId) || !isUuid(input.mediaId)) {
    throw new Error("derivativeObjectPath requires UUID identifiers");
  }
  if (!Number.isInteger(contractVersion) || contractVersion < 1) {
    throw new Error("derivativeObjectPath requires a positive contract version");
  }
  const leaf =
    type === "POSTER" ? `poster-v${contractVersion}.webp` : `analysis-v${contractVersion}.mp4`;
  return (
    `properties/${input.propertyId}` +
    `/inspections/${input.inspectionId}` +
    `/media/${input.mediaId}` +
    `/${leaf}`
  );
}

export const DERIVATIVE_MIME: Record<DerivativeType, string> = {
  POSTER: "image/webp",
  ANALYSIS_VIDEO: "video/mp4",
};

export { PROPERTY_EVIDENCE_BUCKET };

// ── Callback credential ────────────────────────────────────────────────────

const SHA256_RE = /^[0-9a-f]{64}$/;

export function isCanonicalTokenHash(value: unknown): value is string {
  return typeof value === "string" && SHA256_RE.test(value);
}

/**
 * Is this callback still entitled to commit?
 *
 * Expiry is checked against the SERVER clock, and a job that has already reached
 * a terminal state cannot be re-decided by a late arrival.
 */
export function callbackWindowOpen(expiresAt: string | null, now: Date): boolean {
  if (!expiresAt) return false;
  const t = Date.parse(expiresAt);
  return Number.isFinite(t) && t > now.getTime();
}

// ── Worker output validation ───────────────────────────────────────────────

export type DerivativeReport = {
  derivativeType: DerivativeType;
  objectPath: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  sha256: string;
};

export type CallbackValidation =
  | { ok: true; derivatives: DerivativeReport[] }
  | { ok: false; reason: string };

/**
 * Validate what the worker claims it produced.
 *
 * The worker is ours, which is exactly why this exists: it is still a separate
 * process across a network boundary, and "we wrote it" has never been an access
 * control. Paths are compared against the ones the server assigned, so the
 * callback cannot point a derivative row at bytes belonging to another media
 * item.
 */
export function validateDerivativeReports(
  reported: unknown,
  expectedPaths: Record<DerivativeType, string>,
): CallbackValidation {
  if (!Array.isArray(reported)) return { ok: false, reason: "derivatives must be an array" };
  if (reported.length !== DERIVATIVE_TYPES.length) {
    return { ok: false, reason: `expected ${DERIVATIVE_TYPES.length} derivatives` };
  }

  const seen = new Set<string>();
  const out: DerivativeReport[] = [];

  for (const raw of reported) {
    if (!raw || typeof raw !== "object") return { ok: false, reason: "derivative must be an object" };
    const d = raw as Record<string, unknown>;
    const type = d.derivativeType;
    if (typeof type !== "string" || !(DERIVATIVE_TYPES as readonly string[]).includes(type)) {
      return { ok: false, reason: `unsupported derivative type` };
    }
    const derivativeType = type as DerivativeType;
    if (seen.has(derivativeType)) return { ok: false, reason: "duplicate derivative type" };
    seen.add(derivativeType);

    if (d.objectPath !== expectedPaths[derivativeType]) {
      return { ok: false, reason: `object path does not match the assigned path` };
    }
    if (d.mimeType !== DERIVATIVE_MIME[derivativeType]) {
      return { ok: false, reason: `unexpected mime for ${derivativeType}` };
    }
    if (typeof d.sha256 !== "string" || !SHA256_RE.test(d.sha256)) {
      return { ok: false, reason: `bad sha256 for ${derivativeType}` };
    }
    const sizeBytes = Number(d.sizeBytes);
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > 200 * 1024 * 1024) {
      return { ok: false, reason: `bad size for ${derivativeType}` };
    }
    const width = d.width === null || d.width === undefined ? null : Number(d.width);
    const height = d.height === null || d.height === undefined ? null : Number(d.height);
    if ((width !== null && !(width > 0 && width <= 4096)) || (height !== null && !(height > 0 && height <= 4096))) {
      return { ok: false, reason: `bad dimensions for ${derivativeType}` };
    }

    let durationMs: number | null = null;
    if (derivativeType === "ANALYSIS_VIDEO") {
      durationMs = Number(d.durationMs);
      if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 10 * 60_000) {
        return { ok: false, reason: "bad analysis duration" };
      }
    } else if (d.durationMs !== null && d.durationMs !== undefined) {
      return { ok: false, reason: "poster must not carry a duration" };
    }

    out.push({ derivativeType, objectPath: d.objectPath as string, mimeType: d.mimeType as string,
      sizeBytes, width, height, durationMs, sha256: d.sha256 });
  }

  return { ok: true, derivatives: out };
}
