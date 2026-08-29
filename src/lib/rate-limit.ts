import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { clientIpHash } from "@/lib/review/ip";

// Per-IP fixed-window throttle for anonymous write surfaces, wrapping the
// atomic `rate_limit_hit` RPC (migration 0025). Centralised so every public
// action throttles the same way instead of re-deriving it — `review-actions.ts`
// had the only copy, and the audit found the sibling surfaces (story, waitlist,
// feedback, OTP) had no throttle at all, enabling row floods and victim
// email-bombing.
//
// FAILS CLOSED: returns `false` (refuse) on any RPC error, so a transient blip
// can't drop the guard. Must be called on the SERVICE-ROLE client — the RPC is
// granted to service_role only.

export interface RateLimit {
  /** Distinct action namespace, e.g. "story-submit". Keeps buckets separate. */
  action: string;
  /** Fixed window length, seconds. */
  windowSeconds: number;
  /** Max allowed hits per window per IP. */
  max: number;
}

/**
 * @returns `true` when the caller is UNDER the limit (proceed); `false` when
 * over the limit OR on any error (refuse).
 */
export async function allowByIp(
  db: SupabaseClient<Database>,
  headers: Headers,
  limit: RateLimit,
): Promise<boolean> {
  const { data: allowed, error } = await db.rpc("rate_limit_hit", {
    p_bucket: `${limit.action}:${clientIpHash(headers)}`,
    p_window_seconds: limit.windowSeconds,
    p_max: limit.max,
  });
  return !error && allowed !== false;
}
