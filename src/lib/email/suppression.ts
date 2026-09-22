// Email suppression list (Restart London + future broadcasts). A suppressed
// address must never receive another send, regardless of campaign — this is the
// hard floor that one-click unsubscribe and bounce handling write into, and
// that the eligibility query reads from.
//
// email_suppressions has `email` (lowercased) as its PRIMARY KEY. Writes are
// idempotent: re-suppressing an already-suppressed address is a no-op, never an
// error. Best-effort by contract — suppressEmail must never throw and break the
// action that triggered it (an unsubscribe click, a bounce webhook).
//
// Server-only: uses the service-role client; never import from a "use client"
// module.

import { supabaseAdmin } from "@/lib/supabase/admin";

/** Normalise an address the same way everywhere we key on it. */
function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Add an address to the suppression list (idempotent). Lowercased + trimmed
 * before write. Uses upsert so re-suppressing an existing address is a no-op
 * rather than a primary-key conflict. Never throws: a suppression that can't be
 * recorded is logged, but the calling action (unsubscribe / bounce handling)
 * still completes.
 */
export async function suppressEmail(
  email: string,
  reason: string,
  source?: string,
): Promise<void> {
  const normalised = normaliseEmail(email);
  if (!normalised) return; // nothing meaningful to suppress

  try {
    const db = supabaseAdmin();
    const { error } = await db
      .from("email_suppressions")
      .upsert(
        {
          email: normalised,
          reason,
          source: source ?? null,
        },
        { onConflict: "email", ignoreDuplicates: true },
      );
    if (error) {
      console.error(
        `[suppression] could not suppress ${normalised}: ${error.message}`,
      );
    }
  } catch (err) {
    console.error("[suppression] unexpected error (non-fatal):", err);
  }
}

/** Three answers, because "we could not look" is not "nothing was found". */
export type SuppressionStatus = "suppressed" | "not-suppressed" | "unavailable";

/**
 * Look the address up and say WHICH of the three happened.
 *
 * `isSuppressed` below collapses this to a boolean and fails open, which is
 * right for the campaign paths: they also exclude suppressed addresses in the
 * eligibility query, so that read is a second line of defence and a transient
 * failure cannot send to a suppressed address on its own.
 *
 * It is NOT right where this lookup is the ONLY check — the Events ticket route
 * has no eligibility query behind it, so a failed read that returns false would
 * send to a suppressed address on the first try. Those callers use this
 * function and defer on `unavailable`.
 */
export async function suppressionStatus(
  email: string,
): Promise<SuppressionStatus> {
  const normalised = normaliseEmail(email);
  // Nothing to look up. Not a lookup failure: an empty address is rejected by
  // the caller's own validation long before this.
  if (!normalised) return "not-suppressed";

  try {
    const db = supabaseAdmin();
    const { data, error } = await db
      .from("email_suppressions")
      .select("email")
      .eq("email", normalised)
      .maybeSingle();
    if (error) {
      console.error(
        `[suppression] lookup failed for ${normalised}: ${error.message}`,
      );
      return "unavailable";
    }
    return data !== null ? "suppressed" : "not-suppressed";
  } catch (err) {
    // Includes a missing SUPABASE_SERVICE_ROLE_KEY, which throws in
    // supabaseAdmin(). A deployment with no credential can look up nothing.
    console.error("[suppression] unexpected lookup error (non-fatal):", err);
    return "unavailable";
  }
}

/**
 * Whether an address is on the suppression list. Lowercased + trimmed before
 * the lookup. On any error returns false (fails open for the read) — callers
 * additionally exclude suppressed addresses at query time, so a transient read
 * failure here can never cause a send to a suppressed address on its own.
 *
 * Unchanged behaviour, now expressed through `suppressionStatus` so there is
 * one query and the fail-open decision is visible in one line rather than
 * buried in two catch blocks.
 */
export async function isSuppressed(email: string): Promise<boolean> {
  return (await suppressionStatus(email)) === "suppressed";
}
