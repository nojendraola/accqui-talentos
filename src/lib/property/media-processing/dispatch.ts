import "server-only";

// Enqueue and dispatch deterministic media processing. SERVER-ONLY.
//
// The browser never invokes Cloud Run and never learns that it exists. A job is
// created in Postgres when a video commits, and dispatch is a separate step that
// can be retried, recovered and reasoned about after the fact.

import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { evidenceStorage } from "../evidence-storage";
import {
  DERIVATIVE_MIME,
  DERIVATIVE_TYPES,
  MEDIA_PROCESSING_CONTRACT_VERSION,
  MEDIA_PROCESSING_JOB_DEADLINE_SECONDS,
  MEDIA_PROCESSING_MAX_ATTEMPTS,
  MEDIA_PROCESSING_SIGNED_TTL_SECONDS,
  derivativeObjectPath,
  isMediaProcessingEnabled,
  type DerivativeType,
} from "./config";
import { invokeMediaProcessor, isDispatchConfigured } from "./google-auth";

/**
 * Queue processing for a freshly committed video.
 *
 * Never throws into the caller. Video finalisation must succeed whether or not
 * processing can be arranged — the original is evidence, the derivatives are
 * enrichment, and confusing the two would make Google Cloud a dependency of
 * capturing evidence at all.
 */
export async function enqueueVideoProcessing(mediaId: string): Promise<{ jobId: string | null }> {
  if (!isMediaProcessingEnabled()) return { jobId: null };
  try {
    const db = supabaseAdmin();
    const { data, error } = await db
      .from("property_media_processing_jobs")
      .insert({
        media_id: mediaId,
        job_type: "PROCESS_VIDEO",
        processing_contract_version: MEDIA_PROCESSING_CONTRACT_VERSION,
        max_attempts: MEDIA_PROCESSING_MAX_ATTEMPTS,
      })
      .select("id")
      .maybeSingle();

    if (!error) return { jobId: data?.id ?? null };

    // 23505 on the (media, type, contract) unique index means a job already
    // exists — the desired end state, not a failure. Resolving to the existing
    // row is what stops a retried finalisation buying a second transcode.
    if (error.code === "23505") {
      const { data: existing } = await db
        .from("property_media_processing_jobs")
        .select("id")
        .eq("media_id", mediaId)
        .eq("job_type", "PROCESS_VIDEO")
        .eq("processing_contract_version", MEDIA_PROCESSING_CONTRACT_VERSION)
        .maybeSingle();
      return { jobId: existing?.id ?? null };
    }
    console.error("[media-processing] enqueue failed:", error.message);
    return { jobId: null };
  } catch (e) {
    console.error("[media-processing] enqueue threw:", (e as Error).message);
    return { jobId: null };
  }
}

export interface ClaimedJob {
  id: string;
  mediaId: string;
  attemptCount: number;
  contractVersion: number;
}

/**
 * Atomically claim one job.
 *
 * A single guarded UPDATE ... RETURNING, not a SELECT followed by an unrelated
 * UPDATE: the `status` predicate in the WHERE clause is what makes two
 * dispatchers racing on the same row resolve to exactly one winner.
 *
 * QUEUED only. The 0033 guard permits FAILED -> QUEUED but NOT FAILED ->
 * DISPATCHED, so re-running a failed job is a deliberate re-queue, never a side
 * effect of dispatch — otherwise a permanently-failed OUTPUT_INVALID job would
 * be re-dispatchable by any caller and `isRetryableError` would decide nothing.
 * `next_attempt_at` is honoured here too, so a backed-off retry is not claimed
 * before its delay has elapsed.
 */
export async function claimJob(jobId: string): Promise<ClaimedJob | null> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("property_media_processing_jobs")
    .update({ status: "DISPATCHED", dispatched_at: new Date().toISOString() })
    .eq("id", jobId)
    .eq("status", "QUEUED")
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${new Date().toISOString()}`)
    .select("id, media_id, attempt_count, processing_contract_version")
    .maybeSingle();
  if (error || !data) return null;
  return {
    id: data.id,
    mediaId: data.media_id,
    attemptCount: data.attempt_count,
    contractVersion: data.processing_contract_version,
  };
}

export type DispatchOutcome =
  | { ok: true; jobId: string }
  | { ok: false; jobId: string; errorCode: string };

/**
 * Mint the worker's capabilities and invoke it.
 *
 * Everything the worker may touch is decided HERE: one signed read of one
 * original, two signed writes to two predetermined keys, one job-scoped callback
 * token. It receives no Supabase credential, no shared internal secret, and
 * nothing identifying the property or the people in it.
 */
export async function dispatchJob(jobId: string, callbackBaseUrl: string): Promise<DispatchOutcome> {
  const db = supabaseAdmin();

  if (!isDispatchConfigured()) {
    await failJob(jobId, "DISPATCH_FAILED", "dispatcher not configured");
    return { ok: false, jobId, errorCode: "DISPATCH_FAILED" };
  }

  const claimed = await claimJob(jobId);
  if (!claimed) return { ok: false, jobId, errorCode: "DISPATCH_FAILED" };

  const { data: media } = await supabaseAdmin()
    .from("property_media")
    .select("id, property_id, inspection_id, status, media_type, original_object_path, container, video_codec, duration_ms, size_bytes")
    .eq("id", claimed.mediaId)
    .maybeSingle();

  // Re-checked at dispatch, not just at enqueue: a video can be purge-requested
  // between the two, and a signed read minted afterwards would hand out bytes
  // the product has already decided to withdraw.
  if (!media || media.media_type !== "VIDEO" || media.status !== "READY") {
    await failJob(jobId, "INPUT_INVALID", "media is no longer a READY video");
    return { ok: false, jobId, errorCode: "INPUT_INVALID" };
  }

  const storage = evidenceStorage();
  const inputUrl = await storage.createReadAuthorization(
    media.original_object_path,
    MEDIA_PROCESSING_SIGNED_TTL_SECONDS,
  );
  if (!inputUrl) {
    await failJob(jobId, "DISPATCH_FAILED", "could not mint input read");
    return { ok: false, jobId, errorCode: "DISPATCH_FAILED" };
  }

  const paths = derivativePathsFor(media.property_id, media.inspection_id, media.id, claimed.contractVersion);
  const uploads: Partial<Record<DerivativeType, { url: string; path: string; contentType: string }>> = {};
  for (const type of DERIVATIVE_TYPES) {
    const auth = await storage.createDerivativeUploadAuthorization(paths[type]);
    if (!auth) {
      await failJob(jobId, "DISPATCH_FAILED", "could not mint output capability");
      return { ok: false, jobId, errorCode: "DISPATCH_FAILED" };
    }
    uploads[type] = { url: auth.signedUrl, path: paths[type], contentType: DERIVATIVE_MIME[type] };
  }

  // High-entropy, job-scoped, expiring. Only the HASH is stored, so this table
  // leaking does not yield a usable callback capability.
  const callbackToken = randomBytes(32).toString("hex");
  const callbackTokenHash = createHash("sha256").update(callbackToken).digest("hex");
  const callbackExpiresAt = new Date(Date.now() + MEDIA_PROCESSING_JOB_DEADLINE_SECONDS * 1000);

  await db
    .from("property_media_processing_jobs")
    .update({
      callback_token_hash: callbackTokenHash,
      callback_expires_at: callbackExpiresAt.toISOString(),
      attempt_count: claimed.attemptCount + 1,
    })
    .eq("id", jobId);

  const result = await invokeMediaProcessor({
    jobId,
    mediaId: media.id,
    processingContractVersion: claimed.contractVersion,
    inputUrl,
    posterUpload: uploads.POSTER,
    analysisUpload: uploads.ANALYSIS_VIDEO,
    callbackUrl: `${callbackBaseUrl}/api/internal/media-processing-callback`,
    callbackToken,
    // Sanity facts only. Deliberately no address, no name, no coordinates —
    // the worker has no need to know whose home this is.
    expected: {
      container: media.container,
      videoCodec: media.video_codec,
      durationMs: media.duration_ms,
      sizeBytes: media.size_bytes,
    },
  });

  if (!result.ok) {
    await failJob(jobId, "DISPATCH_FAILED", `worker dispatch: ${result.reason}`);
    return { ok: false, jobId, errorCode: "DISPATCH_FAILED" };
  }

  await db
    .from("property_media_processing_jobs")
    .update({ status: "PROCESSING", started_at: new Date().toISOString(), worker_request_id: result.workerRequestId })
    .eq("id", jobId)
    .eq("status", "DISPATCHED");

  return { ok: true, jobId };
}

export function derivativePathsFor(
  propertyId: string,
  inspectionId: string,
  mediaId: string,
  contractVersion: number,
): Record<DerivativeType, string> {
  return {
    POSTER: derivativeObjectPath({ propertyId, inspectionId, mediaId }, "POSTER", contractVersion),
    ANALYSIS_VIDEO: derivativeObjectPath({ propertyId, inspectionId, mediaId }, "ANALYSIS_VIDEO", contractVersion),
  };
}

async function failJob(jobId: string, errorCode: string, sanitizedMessage: string): Promise<void> {
  await supabaseAdmin()
    .from("property_media_processing_jobs")
    .update({
      status: "FAILED",
      finished_at: new Date().toISOString(),
      error_code: errorCode,
      error_message_sanitized: sanitizedMessage.slice(0, 500),
    })
    .eq("id", jobId)
    // Same re-assertion every other status write in this feature makes: a job
    // that reached a terminal state between the decision and this write is left
    // as it was, rather than being raced backwards into FAILED.
    .in("status", ["QUEUED", "DISPATCHED", "PROCESSING"]);
}
