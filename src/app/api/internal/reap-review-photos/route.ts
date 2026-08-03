// POST /api/internal/reap-review-photos — clean up abandoned photo uploads.
//
// Called on a schedule by netlify/functions/reap-review-photos.mjs with
// `Authorization: Bearer CRON_SECRET`. All logic + auth live here so they
// deploy with the app (mirrors the outbox-dispatch pattern).
//
// What it reaps:
//   1. review_photos rows with submission_id NULL older than the TTL, plus
//      their storage objects. Signed-URL uploads always write the row first
//      (createReviewPhotoUpload), so a null-submission row past the TTL is a
//      genuine orphan — a draft the user started and never submitted. A live
//      session is nowhere near TTL_HOURS old, so in-progress drafts are safe.
//      RECONCILIATION: a null row whose draft_id matches a COMMITTED submission
//      (review_submissions.draft_id, 0026) is re-attached rather than deleted —
//      that recovers the rare case where the submit-time stamp was lost.
//   2. Stale public.rate_limits counter rows (fixed-window buckets whose window
//      is long expired), so that table can't grow without bound.
//
// DARK DEPLOY: with CRON_SECRET unset this rejects every call (401) and the
// scheduled trigger no-ops, so nothing is ever deleted until the founder wires
// the same CRON_SECRET the outbox dispatcher already uses.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import { createHash, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";

// Uses node:crypto + the service-role client; keep it on the Node runtime.
export const runtime = "nodejs";

// A draft's photos are reapable this long after they were minted.
const TTL_HOURS = 24;
// Cap rows touched per delete so one statement stays well within the budget.
const BATCH = 500;
// Batches per run — lets one invocation drain a backlog of up to BATCH*MAX_ITER.
const MAX_ITER = 10;
const BUCKET = UPLOAD_LIMITS.review.bucket;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

// Constant-time secret comparison: hash both sides to fixed-length digests so
// timingSafeEqual never throws on length mismatch and leaks neither.
function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request: Request): Promise<Response> {
  // ── Auth: Bearer CRON_SECRET, timing-safe ─────────────────────────────────
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.warn("[reap-review-photos] CRON_SECRET is unset — rejecting call.");
    return json({ error: "Not authorised." }, 401);
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ")
    ? header.slice("Bearer ".length)
    : "";
  if (!token || !secretsMatch(token, secret)) {
    return json({ error: "Not authorised." }, 401);
  }

  const db = supabaseAdmin();
  const cutoff = new Date(Date.now() - TTL_HOURS * 3600_000).toISOString();

  // 1) Orphan photos: never-attached rows past the TTL. Drain OLDEST first, in
  //    bounded batches, up to MAX_ITER per run so a backlog converges instead of
  //    starving the oldest rows. A photo whose draft_id matches a COMMITTED
  //    submission is RECONCILED (re-attached), not deleted — that covers the
  //    rare case where the submit-time stamp was lost.
  let reapedPhotos = 0;
  let reconciled = 0;
  let removeFailed = false;
  for (let iter = 0; iter < MAX_ITER; iter++) {
    const { data: orphans, error: readErr } = await db
      .from("review_photos")
      .select("id, draft_id")
      .is("submission_id", null)
      .lt("created_at", cutoff)
      .order("created_at", { ascending: true })
      .limit(BATCH);
    if (readErr) {
      console.error("[reap-review-photos] read failed:", readErr.message);
      return json({ error: "read failed", reaped_photos: reapedPhotos }, 500);
    }
    const rows = (orphans ?? []) as Array<{ id: string; draft_id: string | null }>;
    if (rows.length === 0) break;

    // Reconcile: find committed submissions for these drafts and re-attach.
    const draftIds = [
      ...new Set(rows.map((r) => r.draft_id).filter((d): d is string => Boolean(d))),
    ];
    const draftToSub = new Map<string, string>();
    if (draftIds.length > 0) {
      const { data: subs } = await db
        .from("review_submissions")
        .select("id, draft_id")
        .in("draft_id", draftIds);
      for (const s of subs ?? []) if (s.draft_id) draftToSub.set(s.draft_id, s.id);
    }
    for (const [draft, subId] of draftToSub) {
      const { error: reErr } = await db
        .from("review_photos")
        .update({ submission_id: subId })
        .eq("draft_id", draft)
        .is("submission_id", null);
      if (reErr) {
        console.error("[reap-review-photos] re-stamp failed:", reErr.message);
      } else {
        reconciled++;
      }
    }

    // Delete the GENUINE orphans (draft has no committed submission). Re-assert
    // submission_id IS NULL so a row stamped/reconciled since the read is left
    // untouched; RETURNING gives the paths of rows actually deleted, so we only
    // remove objects for genuine orphans — never an attached photo's bytes.
    const deleteIds = rows
      .filter((r) => !(r.draft_id && draftToSub.has(r.draft_id)))
      .map((r) => r.id);
    if (deleteIds.length > 0) {
      const { data: deleted, error: delErr } = await db
        .from("review_photos")
        .delete()
        .in("id", deleteIds)
        .is("submission_id", null)
        .select("storage_path");
      if (delErr) {
        console.error("[reap-review-photos] delete failed:", delErr.message);
        return json({ error: "delete failed", reaped_photos: reapedPhotos }, 500);
      }
      const paths = (deleted ?? [])
        .map((d) => d.storage_path)
        .filter((p): p is string => Boolean(p));
      if (paths.length > 0) {
        const { error: rmErr } = await db.storage.from(BUCKET).remove(paths);
        if (rmErr) {
          removeFailed = true;
          console.error(
            "[reap-review-photos] CRITICAL storage remove error — objects may be stranded:",
            rmErr.message,
          );
        }
      }
      reapedPhotos += deleted?.length ?? 0;
    }
    if (rows.length < BATCH) break; // no full batch left — drained
  }

  // 2) Prune expired rate-limit counters (bounded, oldest first) so that table
  //    can't grow without bound and one run stays within budget.
  const rlCutoff = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data: staleRl } = await db
    .from("rate_limits")
    .select("bucket")
    .lt("window_start", rlCutoff)
    .order("window_start", { ascending: true })
    .limit(BATCH);
  const buckets = (staleRl ?? []).map((r) => r.bucket);
  if (buckets.length > 0) {
    const { error: rlErr } = await db
      .from("rate_limits")
      .delete()
      .in("bucket", buckets);
    if (rlErr) {
      console.error("[reap-review-photos] rate_limits prune error:", rlErr.message);
    }
  }

  return json({
    reaped_photos: reapedPhotos,
    reconciled,
    remove_failed: removeFailed,
  });
}
