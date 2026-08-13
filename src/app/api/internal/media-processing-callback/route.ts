// POST /api/internal/media-processing-callback — the media worker reports back.
//
// ── WHY THIS IS THE MOST SECURITY-SENSITIVE ROUTE IN THE FEATURE ──────────
// It is the only path by which a process outside Netlify causes rows to be
// written. Cloud Run runs our own image, but "we wrote it" has never been an
// access control: it is a separate process across the public internet, and this
// endpoint is reachable by anyone who can find the URL.
//
// So authorisation here is a per-job capability, not a shared secret:
//
//   • The token is minted at dispatch, 256 bits, and used for exactly one job.
//     A leak compromises one job, not the pipeline.
//   • Only its SHA-256 is stored, compared in constant time. The table leaking
//     does not yield a usable token.
//   • It expires. A worker that stalls past the deadline cannot commit later.
//   • It only commits the job it names — the job's own hash must match.
//
// And even a caller holding a valid token cannot say much: object paths are
// compared against the paths the SERVER assigned at dispatch, so a compromised
// worker cannot point a derivative row at another media item's bytes.
//
// WHAT IS VERIFIED versus WHAT IS REPORTED. The SHA-256 and the byte length are
// re-derived here from the object actually in the bucket — a hash is only
// meaningful when the server computes it from what it stored. Width, height and
// duration are worker-reported metadata, bounds-checked but not re-measured, and
// are treated the same way `client_captured_at` is on the original: descriptive,
// never presented as proven. That is acceptable only because derivatives are
// explicitly outside the integrity claim; the original's hash is untouched by
// anything in this file.

import { createHash, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  isCanonicalTokenHash,
  callbackWindowOpen,
  validateDerivativeReports,
  isRetryableError,
  nextAttemptDelaySeconds,
  type DerivativeType,
} from "@/lib/property/media-processing/config";
import { derivativePathsFor } from "@/lib/property/media-processing/dispatch";
import { evidenceStorage } from "@/lib/property/evidence-storage";
import { logAudit } from "@/lib/audit";

// node:crypto, the service-role client and a storage read — Node runtime.
export const runtime = "nodejs";

const CALLBACK_TOKEN_HEADER = "x-accqui-callback-token";

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function hashesMatch(providedToken: string, storedHash: string): boolean {
  const provided = createHash("sha256").update(providedToken).digest("hex");
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(storedHash, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(request: Request): Promise<Response> {
  const token = request.headers.get(CALLBACK_TOKEN_HEADER) ?? "";
  // 64 hex characters. Cheap shape check before any database work, so an
  // unauthenticated scanner cannot make us do lookups.
  if (!/^[0-9a-f]{64}$/.test(token)) return json({ error: "Not authorised." }, 401);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Bad request." }, 400);
  }

  const jobId = typeof body.jobId === "string" ? body.jobId : null;
  const mediaId = typeof body.mediaId === "string" ? body.mediaId : null;
  const contractVersion = Number(body.processingContractVersion);
  if (!jobId || !mediaId || !Number.isInteger(contractVersion)) {
    return json({ error: "Bad request." }, 400);
  }

  const db = supabaseAdmin();
  const { data: job } = await db
    .from("property_media_processing_jobs")
    .select(
      "id, media_id, status, attempt_count, max_attempts, processing_contract_version, callback_token_hash, callback_expires_at",
    )
    .eq("id", jobId)
    .maybeSingle();

  // Every failure below answers 401 with the same body. A caller probing for
  // valid job ids learns nothing from the difference between "no such job",
  // "wrong token" and "expired".
  if (!job || !isCanonicalTokenHash(job.callback_token_hash)) {
    return json({ error: "Not authorised." }, 401);
  }
  if (!hashesMatch(token, job.callback_token_hash)) {
    return json({ error: "Not authorised." }, 401);
  }
  if (!callbackWindowOpen(job.callback_expires_at, new Date())) {
    return json({ error: "Not authorised." }, 401);
  }
  // The token is job-scoped, so the media and contract it names must be the
  // ones the job was dispatched for.
  if (job.media_id !== mediaId || job.processing_contract_version !== contractVersion) {
    return json({ error: "Not authorised." }, 401);
  }

  // SUCCEEDED is terminal. A duplicate delivery — Cloud Run retrying, or a
  // response lost on the way back — must be a no-op, not a second commit.
  if (job.status === "SUCCEEDED") return json({ ok: true, duplicate: true });
  if (job.status === "CANCELLED") return json({ ok: true, ignored: true });

  const outcome = body.outcome;
  if (outcome === "FAILED") return handleFailure(job, body);
  if (outcome !== "SUCCEEDED") return json({ error: "Bad request." }, 400);

  // ── The media must still be committable ─────────────────────────────────
  // Re-read rather than trust the dispatch-time snapshot: a purge request
  // between dispatch and callback means these derivatives must not be created.
  const { data: media } = await supabaseAdmin()
    .from("property_media")
    .select("id, property_id, inspection_id, status, media_type")
    .eq("id", mediaId)
    .maybeSingle();

  if (!media || media.media_type !== "VIDEO" || media.status !== "READY") {
    await finishJob(jobId, "FAILED", "INPUT_INVALID", "media no longer accepts derivatives");
    // The worker's own uploads are now orphaned bytes; remove them rather than
    // leave objects behind for media the product has withdrawn.
    await discardDerivativeObjects(mediaId, media?.property_id, media?.inspection_id, contractVersion);
    return json({ ok: false, reason: "media_not_committable" });
  }

  const expectedPaths = derivativePathsFor(
    media.property_id,
    media.inspection_id,
    media.id,
    contractVersion,
  );
  const validated = validateDerivativeReports(body.derivatives, expectedPaths);
  if (!validated.ok) {
    await finishJob(jobId, "FAILED", "OUTPUT_INVALID", validated.reason);
    return json({ error: "Bad request." }, 400);
  }

  // ── Independent verification ────────────────────────────────────────────
  // The worker reports a size and a SHA-256. Both are re-derived here from the
  // bytes actually in the bucket. This is the same rule the original evidence
  // path follows: a hash is only meaningful when the server computes it from
  // what it stored.
  const storage = evidenceStorage();
  for (const d of validated.derivatives) {
    const bytes = await storage.readObject(d.objectPath);
    if (!bytes) {
      await finishJob(jobId, "FAILED", "OUTPUT_MISSING", "reported derivative is not in storage");
      return json({ ok: false, reason: "derivative_missing" });
    }
    const actualHash = createHash("sha256").update(bytes).digest("hex");
    if (actualHash !== d.sha256 || bytes.byteLength !== d.sizeBytes) {
      await finishJob(jobId, "FAILED", "OUTPUT_MISMATCH", "stored derivative does not match report");
      return json({ ok: false, reason: "derivative_mismatch" });
    }
  }

  // ── Commit ──────────────────────────────────────────────────────────────
  // Column names are the migration's, not a convenient paraphrase. The
  // derivative row deliberately carries NO property_id/inspection_id: lineage is
  // reached through `media_id`, which is also what the RLS policy joins on, so
  // there is no second copy of the access-relevant facts to drift.
  const rows = validated.derivatives.map((d) => ({
    media_id: media.id,
    derivative_type: d.derivativeType,
    processing_contract_version: contractVersion,
    storage_provider: storage.provider,
    object_path: d.objectPath,
    mime_type: d.mimeType,
    size_bytes: d.sizeBytes,
    sha256: d.sha256,
    width: d.width,
    height: d.height,
    duration_ms: d.durationMs,
    status: "READY" as const,
    ready_at: new Date().toISOString(),
  }));

  const { error: insertErr } = await db
    .from("property_media_derivatives")
    .upsert(rows, { onConflict: "media_id,derivative_type,processing_contract_version" });

  if (insertErr) {
    await finishJob(jobId, "FAILED", "COMMIT_FAILED", insertErr.message.slice(0, 200));
    return json({ ok: false, reason: "commit_failed" }, 500);
  }

  await finishJob(jobId, "SUCCEEDED", null, null);

  // Summary only: no paths, no hashes, no frame content, no location.
  await logAudit({
    action: "property_media.processing_succeeded",
    entityType: "property_media",
    entityId: media.id,
    metadata: { contract_version: contractVersion, derivatives: rows.length },
  });

  return json({ ok: true });
}

/**
 * Record a worker-reported failure.
 *
 * Retryable causes go back to QUEUED with a backoff so the reaper can pick them
 * up; permanent ones stay FAILED. A job that has exhausted its attempts stays
 * FAILED regardless of cause — three identical failures are an answer.
 */
async function handleFailure(
  job: { id: string; attempt_count: number; max_attempts: number },
  body: Record<string, unknown>,
): Promise<Response> {
  const errorCode = typeof body.errorCode === "string" ? body.errorCode : "UNKNOWN";
  const message = typeof body.errorMessage === "string" ? body.errorMessage.slice(0, 500) : null;
  const attemptsLeft = job.attempt_count < job.max_attempts;
  const retry = attemptsLeft && isRetryableError(errorCode);

  if (retry) {
    const delay = nextAttemptDelaySeconds(job.attempt_count);
    await supabaseAdmin()
      .from("property_media_processing_jobs")
      .update({
        status: "QUEUED",
        finished_at: null,
        next_attempt_at: new Date(Date.now() + delay * 1000).toISOString(),
        error_code: errorCode,
        error_message_sanitized: message,
        // Burned with the attempt: a token that outlived its dispatch must not
        // stay valid for the next one.
        callback_token_hash: null,
        callback_expires_at: null,
      })
      .eq("id", job.id)
      .in("status", ["DISPATCHED", "PROCESSING"]);
    return json({ ok: true, retrying: true });
  }

  await finishJob(job.id, "FAILED", errorCode, message);
  return json({ ok: true, retrying: false });
}

async function finishJob(
  jobId: string,
  status: "SUCCEEDED" | "FAILED",
  errorCode: string | null,
  message: string | null,
): Promise<void> {
  await supabaseAdmin()
    .from("property_media_processing_jobs")
    .update({
      status,
      finished_at: new Date().toISOString(),
      error_code: errorCode,
      error_message_sanitized: message ? message.slice(0, 500) : null,
      // The capability dies with the job either way.
      callback_token_hash: null,
      callback_expires_at: null,
    })
    .eq("id", jobId)
    .in("status", ["DISPATCHED", "PROCESSING"]);
}

/**
 * Remove derivative objects the worker uploaded for media that can no longer
 * accept them. Best effort — a failure here leaves bytes for the reaper, never
 * a wrong row in the database.
 */
async function discardDerivativeObjects(
  mediaId: string,
  propertyId: string | undefined,
  inspectionId: string | undefined,
  contractVersion: number,
): Promise<void> {
  if (!propertyId || !inspectionId) return;
  try {
    const paths = derivativePathsFor(propertyId, inspectionId, mediaId, contractVersion);
    const storage = evidenceStorage();
    for (const type of Object.keys(paths) as DerivativeType[]) {
      await storage.deleteObject(paths[type]);
    }
  } catch {
    // Deliberately swallowed: cleanup must never turn into a 500 that makes the
    // worker retry a job whose media is gone.
  }
}
