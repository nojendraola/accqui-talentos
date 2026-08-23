import type { supabaseAdmin } from "@/lib/supabase/admin";

// The single fail-closed reading of the `rate_limit_hit` RPC (migration 0025).
//
// The RPC itself is a race-free atomic fixed-window counter
// (INSERT … ON CONFLICT … RETURNING). This helper owns the ONE security-relevant
// decision every caller must get identically right: a limiter that FAULTS denies
// exactly as an exceeded window does. Callers keep only their bucket and their own
// refusal projection (a 429 envelope vs an ActionResult); they never re-derive the
// guard, so a future caller cannot subtly get the fail-closed semantics wrong.

export interface RateLimitOutcome {
  /** true only when the window is not exceeded AND the RPC succeeded. */
  readonly allowed: boolean;
  /** true when the RPC itself faulted (still denied — fail closed). */
  readonly faulted: boolean;
}

export async function checkRateLimit(
  db: ReturnType<typeof supabaseAdmin>,
  params: { bucket: string; windowSeconds: number; max: number },
): Promise<RateLimitOutcome> {
  const { data: allowed, error } = await db.rpc("rate_limit_hit", {
    p_bucket: params.bucket,
    p_window_seconds: params.windowSeconds,
    p_max: params.max,
  });
  if (error) {
    // "The throttle is broken" and "someone is hammering us" produce the same
    // response but must not produce the same diagnosis — so a fault is logged
    // here, once, and still denies.
    console.error(`[rate-limit] rate_limit_hit failed for ${params.bucket}:`, error.message);
    return { allowed: false, faulted: true };
  }
  // Mirrors the callers' original `allowed === false` denial exactly: the RPC
  // returns a non-null boolean, so `!== false` is `true` iff the window is open.
  return { allowed: allowed !== false, faulted: false };
}
