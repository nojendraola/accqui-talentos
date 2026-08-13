import "server-only";

// Who may see AI in the product.
//
// ── TWO GATES, BOTH REQUIRED ───────────────────────────────────────────────
// `PROPERTY_AI_ENABLED` says the pipeline may run at all. Beta membership says
// THIS person is one of the small group who should meet it first. Either alone
// is wrong: a global flag would switch AI on for every renter the moment it was
// set, and a cohort check alone would let the UI offer a button the server
// would refuse.
//
// ── AND THIS IS NOT THE CONTROL ────────────────────────────────────────────
// Hiding the button is a courtesy, not a boundary. `requestRoomAnalysisCore`
// re-checks the flag itself and would refuse regardless — same rule the capture
// surface follows. This exists so an ordinary renter never meets a control that
// fails when pressed.
//
// Reuses the existing `beta_testers` table rather than inventing a cohort
// system. A second source of truth for "is this person a tester" is a second
// thing to forget to update.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { isPropertyAiEnabled } from "@/lib/property/ai";

/**
 * Is the AI product surface available to this user?
 *
 * Fails closed on every unknown: no user, no flag, no row, or a query error all
 * resolve to false.
 */
export async function isAiBetaVisible(userId: string | null): Promise<boolean> {
  if (!userId) return false;
  if (!isPropertyAiEnabled()) return false;

  const { data, error } = await supabaseAdmin()
    .from("beta_testers")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) return false;
  return !!data;
}
