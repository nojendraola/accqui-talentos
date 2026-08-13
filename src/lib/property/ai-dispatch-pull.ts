import "server-only";

// The dispatch pull capability.
//
// ── WHY A PULL AND NOT A PUSH ──────────────────────────────────────────────
// Netlify cannot obtain a Google identity, and the two ways to give it one are
// both refused: a downloadable service-account key, or a public Cloud Run
// worker. So the direction is inverted. A Google-side dispatcher, which has a
// native identity for free, ASKS Accqui for work. Netlify never holds a Google
// credential and the worker stays private.
//
// ── WHAT THE CALLER GETS ───────────────────────────────────────────────────
// A bounded list of worker envelopes and nothing else. This endpoint runs
// inside trusted Accqui server code and uses the service role internally, but
// what leaves is narrow by construction: no address, no postcode, no
// coordinates, no names, no emails, no tenancy, no arbitrary rows. The
// dispatcher is a courier and is handed only what a courier needs.
//
// ── THE SECRET IS AN APPLICATION CAPABILITY ────────────────────────────────
// Deliberately NOT CRON_SECRET, not the callback token, not OTP_PEPPER, not the
// Supabase service role. Distinct blast radius: a leak lets someone drain the
// AI queue into their own worker, which is bad; it does not let them read
// evidence or forge a callback.

import { createHash, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { claimAiRunForDispatch } from "@/lib/property/ai-remote";
import type { WorkerRequest } from "@/lib/property/ai/worker-contract";

/** Small on purpose. A dispatcher tick should not be able to drain the queue. */
export const MAX_PULL_BATCH = 3;

/**
 * Constant-time secret comparison.
 *
 * Hashed first so the comparison is over fixed-length buffers — `timingSafeEqual`
 * throws on a length mismatch, and that throw is itself an oracle for the
 * secret's length.
 */
export function dispatchSecretMatches(presented: string | null): boolean {
  const expected = process.env.AI_DISPATCH_PULL_SECRET;
  if (!expected || !presented) return false;
  const a = createHash("sha256").update(presented).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export interface PullResult {
  envelopes: WorkerRequest[];
}

/**
 * Claim up to `MAX_PULL_BATCH` eligible runs and return their worker envelopes.
 *
 * The claim is delegated to `claimAiRunForDispatch` — the same function the dev
 * dispatcher uses, already covering the atomic status transition, the run-media
 * freeze, callback token minting and signed-read generation. Re-implementing any
 * of that here would create a second claim path to keep in agreement with the
 * first, and the two would drift the first time one was changed.
 */
export async function pullDispatchableRuns(limit = MAX_PULL_BATCH): Promise<PullResult> {
  const db = supabaseAdmin();

  // MEASURED: the clamp used to be spent on the candidate query and the loop
  // guard still compared against the CALLER's number, so `{"limit": 100}`
  // returned 6 envelopes — twice the documented ceiling — because the break at
  // `>= 100` could never fire. Clamp ONCE, here, and use that value for both.
  // The unit test asserted the constant rather than the behaviour, which is
  // exactly how a bound goes missing without anything turning red.
  const batch = Math.max(1, Math.min(Math.floor(limit) || 1, MAX_PULL_BATCH));

  // Candidates only. The CLAIM is what actually decides — two dispatchers can
  // read the same row here and exactly one will win the guarded UPDATE inside
  // `claimAiRunForDispatch`. Over-read so a lost race still fills the batch.
  const { data: candidates } = await db
    .from("property_ai_runs")
    .select("id")
    .eq("status", "QUEUED")
    .eq("provider", "gemini")
    .order("created_at", { ascending: true })
    .limit(batch * 2);

  const envelopes: WorkerRequest[] = [];
  for (const row of candidates ?? []) {
    if (envelopes.length >= batch) break;
    const claim = await claimAiRunForDispatch(row.id);
    // A loss is ordinary: another dispatcher took it, or the run stopped being
    // eligible. Skip quietly rather than failing the whole batch.
    if (claim.ok) envelopes.push(claim.request);
  }

  return { envelopes };
}

export type DispatchFailureClass = "NEVER_SENT";

/**
 * Requeue a run the dispatcher definitively never delivered.
 *
 * ── THE ONE CASE THIS IS SAFE FOR ──────────────────────────────────────────
 * Only `NEVER_SENT` — the dispatcher failed BEFORE the worker accepted the
 * request, so no model call can have happened. Once the worker answers 202 the
 * outcome is unknown, Gemini may already have been billed, and requeuing would
 * buy the same answer twice. That case is left to the reaper, which fails it
 * as UNKNOWN and never retries.
 *
 * Guarded on `status = 'RUNNING'`, so a late or replayed failure report cannot
 * reopen a run the callback already completed.
 */
export async function reportDispatchFailure(
  runId: string,
  failureClass: DispatchFailureClass,
): Promise<{ ok: boolean; requeued: boolean }> {
  if (failureClass !== "NEVER_SENT") return { ok: false, requeued: false };

  const { data } = await supabaseAdmin()
    .from("property_ai_runs")
    .update({
      status: "QUEUED",
      started_at: null,
      dispatched_at: null,
      callback_token_hash: null,
      callback_expires_at: null,
    })
    .eq("id", runId)
    .eq("status", "RUNNING")
    // Belt and braces: only a run we know never left. If `dispatched_at` was
    // cleared by something else, this simply matches nothing.
    .not("dispatched_at", "is", null)
    .select("id")
    .maybeSingle();

  return { ok: true, requeued: !!data };
}
