import "server-only";

// Who may use AI in the product.
//
// ── TWO GATES, BOTH REQUIRED, BOTH ON THE SERVER ───────────────────────────
// `PROPERTY_AI_ENABLED` says the pipeline may run at all. Cohort membership
// says THIS person is one of the small group who should meet it first. Either
// alone is wrong: a global flag would switch AI on for every renter the moment
// it was set, and a cohort check alone would let the UI offer a button the
// server would refuse.
//
// ── THE COHORT IS A BOUNDARY, NOT A COURTESY ───────────────────────────────
// It used to be rendering-only: `requestRoomAnalysis` never consulted it, so
// with the flag on, any signed-in renter with a valid occupancy could invoke
// the action directly and buy a Gemini call. `requestRoomAnalysisCore` now
// refuses a non-member, so hiding the button is the courtesy and that is the
// boundary.
//
// Review actions — accept, edit, reject, withdraw — are deliberately NOT gated
// on membership. They spend nothing, they act on observations the renter has
// already been shown, and the resulting finding is the renter's own legal
// record. Removing someone from the cohort must not strand them halfway
// through their own Move-In Record.
//
// Membership itself lives in `beta-cohort.ts` — the property-first entry flow
// gates on the same rows, and a cohort that looked AI-specific would have grown
// a second copy.

import { isBetaCohortMember } from "@/lib/property/beta-cohort";
import { isPropertyAiEnabled } from "@/lib/property/ai";

/**
 * Cohort ONLY — says nothing about whether the AI feature is switched on.
 * Re-exported under the AI name that call sites already use.
 */
export const isAiBetaMember = isBetaCohortMember;

/**
 * Is the AI surface available to this user?
 *
 * Both gates. This is what the UI asks before rendering anything AI-shaped, so
 * an ordinary renter never meets a control that fails when pressed.
 */
export async function isAiBetaVisible(userId: string | null): Promise<boolean> {
  if (!isPropertyAiEnabled()) return false;
  return isBetaCohortMember(userId);
}
