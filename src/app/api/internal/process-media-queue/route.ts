// POST /api/internal/process-media-queue — drive the media processing queue.
//
// Two jobs, in this order:
//
//   1. RECOVER. A job that was dispatched and never called back is presumed
//      lost — Cloud Run crashed, the callback was dropped, the container was
//      evicted mid-transcode. Past the deadline it returns to QUEUED (or FAILED
//      once its attempts are spent). Without this, a lost callback would leave a
//      walkthrough with no poster forever and nothing to show for it.
//
//   2. DISPATCH. Claim due QUEUED jobs and invoke the worker.
//
// Recovery runs FIRST so a job recovered on this pass is dispatched on the same
// pass rather than waiting a full cycle.
//
// DARK DEPLOY: with CRON_SECRET unset every call is rejected, and with
// PROPERTY_MEDIA_PROCESSING_ENABLED unset nothing is dispatched — so this can
// ship, and be scheduled, long before it is allowed to do anything.

import { createHash, timingSafeEqual } from "node:crypto";
import {
  MEDIA_PROCESSING_JOB_DEADLINE_SECONDS,
  isMediaProcessingEnabled,
} from "@/lib/property/media-processing/config";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { dispatchJob } from "@/lib/property/media-processing/dispatch";

export const runtime = "nodejs";

const BATCH = 20;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Where the worker should call back to.
 *
 * Taken from server configuration, never from a request header: a caller who
 * could set the callback base could redirect a job's completion at a host they
 * control. `NEXT_PUBLIC_SITE_URL` is the codebase's existing canonical site
 * origin — public by nature, and read here on the server like everywhere else.
 */
function callbackBaseUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim() || null;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.warn("[process-media-queue] CRON_SECRET is unset — rejecting call.");
    return json({ error: "Not authorised." }, 401);
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  if (!token || !secretsMatch(token, secret)) return json({ error: "Not authorised." }, 401);

  if (!isMediaProcessingEnabled()) {
    return json({ enabled: false, recovered: 0, dispatched: 0, failed: 0 });
  }

  const base = callbackBaseUrl();
  if (!base) {
    console.error("[process-media-queue] no https site URL configured — cannot dispatch.");
    return json({ error: "not configured" }, 500);
  }

  const db = supabaseAdmin();
  const now = new Date();
  const deadline = new Date(now.getTime() - MEDIA_PROCESSING_JOB_DEADLINE_SECONDS * 1000);

  // ── 1. Recover ───────────────────────────────────────────────────────────
  let recovered = 0;
  let abandoned = 0;
  const { data: stale } = await db
    .from("property_media_processing_jobs")
    .select("id, status, attempt_count, max_attempts")
    .in("status", ["DISPATCHED", "PROCESSING"])
    .lt("dispatched_at", deadline.toISOString())
    .limit(BATCH)

  for (const job of stale ?? []) {
    const canRetry = job.attempt_count < job.max_attempts;
    // The status is re-asserted on the UPDATE, so a job whose callback landed
    // between the read and the write is left exactly as the callback left it.
    const { data: touched } = await db
      .from("property_media_processing_jobs")
      .update(
        canRetry
          ? {
              status: "QUEUED",
              next_attempt_at: now.toISOString(),
              error_code: "TIMEOUT",
              error_message_sanitized: "no callback before the job deadline",
              // The lost attempt's capability dies with it.
              callback_token_hash: null,
              callback_expires_at: null,
            }
          : {
              status: "FAILED",
              finished_at: now.toISOString(),
              error_code: "TIMEOUT",
              error_message_sanitized: "no callback before the job deadline",
              callback_token_hash: null,
              callback_expires_at: null,
            },
      )
      .eq("id", job.id)
      .in("status", ["DISPATCHED", "PROCESSING"])
      .select("id");
    if ((touched ?? []).length === 0) continue;
    if (canRetry) recovered++;
    else abandoned++;
  }

  // ── 2. Dispatch ──────────────────────────────────────────────────────────
  const { data: due } = await db
    .from("property_media_processing_jobs")
    .select("id")
    .eq("status", "QUEUED")
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${now.toISOString()}`)
    .order("created_at", { ascending: true })
    .limit(BATCH)

  let dispatched = 0;
  let failed = 0;
  for (const job of due ?? []) {
    // dispatchJob claims atomically, so a second runner overlapping this one
    // loses the claim and skips rather than double-dispatching.
    const result = await dispatchJob(job.id, base);
    if (result.ok) dispatched++;
    else failed++;
  }

  return json({ enabled: true, recovered, abandoned, dispatched, failed });
}
