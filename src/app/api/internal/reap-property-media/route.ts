// POST /api/internal/reap-property-media — clean up abandoned photo uploads.
//
// Called on a schedule by netlify/functions/reap-property-media.mjs with
// `Authorization: Bearer CRON_SECRET`. All logic + auth live here so they deploy
// with the app (mirrors the reap-review-photos / outbox-dispatch pattern).
//
// ── WHAT IT REAPS, AND WHAT IT MUST NEVER TOUCH ───────────────────────────
// Only `PENDING_UPLOAD` rows whose finalisation deadline is comfortably past.
// A row in that state has no committed bytes behind it: authorisation minted a
// path, and either the browser never uploaded, or it uploaded and never came
// back to finalise. Neither is evidence.
//
// It NEVER touches READY. It never touches QUARANTINED — those bytes are the
// record of why something was refused, and they are erased through the purge
// path with its own decision, not by a janitor. The status filter is re-asserted
// on the UPDATE itself, so a row that finalised between the read and the write
// is left alone rather than raced into oblivion.
//
// Storage first, row second: if object removal fails we leave the row PENDING so
// the next run retries. The opposite order would lose the only pointer to the
// object and leak it silently.
//
// DARK DEPLOY: with CRON_SECRET unset this rejects every call (401) and the
// scheduled trigger no-ops, so nothing is deleted until the secret is set.

import { createHash, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { PROPERTY_EVIDENCE_BUCKET } from "@/lib/property/media";

// node:crypto + the service-role client; keep this on the Node runtime.
export const runtime = "nodejs";

/**
 * How long past its finalisation deadline a PENDING_UPLOAD row must sit before
 * it is reapable. The deadline is already only 10 minutes after authorisation,
 * so this is generous headroom for a slow upload, a retry, or a phone that went
 * through a tunnel — we would far rather reap late than reap a photo somebody is
 * still in the middle of saving.
 */
const STALE_AFTER_HOURS = Number(process.env.PROPERTY_MEDIA_STALE_HOURS ?? 6);
const BATCH = 200;
const MAX_ITER = 10;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.warn("[reap-property-media] CRON_SECRET is unset — rejecting call.");
    return json({ error: "Not authorised." }, 401);
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  if (!token || !secretsMatch(token, secret)) {
    return json({ error: "Not authorised." }, 401);
  }

  const db = supabaseAdmin();
  const cutoff = new Date(Date.now() - STALE_AFTER_HOURS * 3600_000).toISOString();

  let reaped = 0;
  let objectsRemoved = 0;
  let objectFailures = 0;

  for (let iter = 0; iter < MAX_ITER; iter++) {
    const { data: stale, error: readErr } = await db
      .from("property_media")
      .select("id, original_object_path")
      .eq("status", "PENDING_UPLOAD")
      .lt("finalisation_deadline", cutoff)
      .order("finalisation_deadline", { ascending: true })
      .limit(BATCH);
    if (readErr) {
      console.error("[reap-property-media] read failed:", readErr.message);
      return json({ error: "read failed", reaped }, 500);
    }
    const rows = stale ?? [];
    if (rows.length === 0) break;

    for (const row of rows) {
      // 1. The object first. A PENDING row's object may or may not exist — an
      //    upload that never happened leaves nothing to remove, which is not an
      //    error.
      const { error: rmErr } = await db.storage
        .from(PROPERTY_EVIDENCE_BUCKET)
        .remove([row.original_object_path]);
      if (rmErr) {
        // Leave the row PENDING and retry next run rather than orphaning bytes.
        objectFailures++;
        console.error("[reap-property-media] object remove failed:", {
          media_id: row.id,
          error: rmErr.message,
        });
        continue;
      }
      objectsRemoved++;

      // 2. Then the row — re-asserting the status so anything that finalised in
      //    the meantime is untouched.
      const { data: updated, error: upErr } = await db
        .from("property_media")
        .update({ status: "FAILED" })
        .eq("id", row.id)
        .eq("status", "PENDING_UPLOAD")
        .select("id");
      if (upErr) {
        console.error("[reap-property-media] status update failed:", upErr.message);
        continue;
      }
      if ((updated ?? []).length > 0) reaped++;
    }
  }

  if (reaped > 0 || objectFailures > 0) {
    // Summary only. No paths, no bytes, no image content, no location.
    await logAudit({
      action: "property_media.reaped_stale_uploads",
      entityType: "property_media",
      metadata: {
        reaped,
        objects_removed: objectsRemoved,
        object_failures: objectFailures,
        stale_after_hours: STALE_AFTER_HOURS,
      },
    });
  }

  return json({ reaped, objects_removed: objectsRemoved, object_failures: objectFailures });
}
