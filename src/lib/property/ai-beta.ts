import "server-only";

// Who may use AI in the product.
//
// ── TWO GATES, BOTH REQUIRED, BOTH ON THE SERVER ───────────────────────────
// `PROPERTY_AI_ENABLED` says the pipeline may run at all. Beta membership says
// THIS person is one of the small group who should meet it first. Either alone
// is wrong: a global flag would switch AI on for every renter the moment it was
// set, and a cohort check alone would let the UI offer a button the server
// would refuse.
//
// ── AND THE COHORT IS NOW A BOUNDARY, NOT A COURTESY ───────────────────────
// It used to be rendering-only: `requestRoomAnalysis` never consulted it, so
// with the flag on, any signed-in renter with a valid occupancy could invoke
// the action directly and buy a Gemini call. `requestRoomAnalysisCore` now
// refuses a non-member, so hiding the button is the courtesy and this is the
// boundary.
//
// Review actions — accept, edit, reject, withdraw — are deliberately NOT gated
// on membership. They spend nothing, they act on observations the renter has
// already been shown, and the resulting finding is the renter's own legal
// record. Removing someone from the cohort must not strand them halfway
// through their own Move-In Record.
//
// ── ONE CANONICAL IDENTITY: user_id ────────────────────────────────────────
// This used to filter `beta_testers.user_id` while every writer upserted on
// `email` and never set `user_id`, so the predicate matched nobody — the gate
// denied every genuine tester, silently. `email` cannot simply become the
// predicate either: `joinBeta` is a PUBLIC action, so enrolment happens before
// an account exists and the row is created with an email and no user.
//
// So: `email` is the ENROLMENT key and `user_id` is the MEMBERSHIP identity.
// The first authenticated resolution adopts the row — matches the account's
// email once, writes `user_id`, and from then on membership is decided by
// `user_id` alone and the email is never consulted again. One identity, with a
// documented one-time bridge, rather than two that can disagree.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { isPropertyAiEnabled } from "@/lib/property/ai";

/**
 * `ilike` is a PATTERN match, and `%`/`_`/`\` in a stored email would make it
 * one. Escape them so this stays an exact, case-insensitive comparison — the
 * same thing the `lower(email)` unique index enforces on the write side.
 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Is this user in the AI beta cohort?
 *
 * Cohort ONLY — says nothing about whether the feature is switched on. Fails
 * closed on every unknown: no user, no row, an ambiguous match, or a query
 * error all resolve to false.
 */
export async function isAiBetaMember(userId: string | null): Promise<boolean> {
  if (!userId) return false;
  const db = supabaseAdmin();

  // ── the canonical predicate ──
  const { data: byId, error: idError } = await db
    .from("beta_testers")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (idError) return false;
  if (byId) return true;

  // ── the one-time bridge ──
  // No row claimed by this user yet. Their enrolment row, if it exists, was
  // created from an email before they had an account.
  const { data: account, error: accountError } = await db.auth.admin.getUserById(userId);
  const email = account?.user?.email?.trim();
  if (accountError || !email) return false;

  const { data: byEmail, error: emailError } = await db
    .from("beta_testers")
    .select("id, user_id")
    .ilike("email", escapeLike(email))
    .limit(2);
  if (emailError || !byEmail || byEmail.length !== 1) return false;

  const row = byEmail[0];
  // Already claimed by somebody else: two accounts cannot share one enrolment,
  // and the safe answer to "which of them is the tester" is neither.
  if (row.user_id && row.user_id !== userId) return false;

  // Adopt it. Guarded on `user_id is null` so two concurrent resolutions
  // cannot both claim, and a failed adoption does not deny a genuine tester —
  // the membership answer is what the email match already told us.
  await db
    .from("beta_testers")
    .update({ user_id: userId })
    .eq("id", row.id)
    .is("user_id", null);

  return true;
}

/**
 * Is the AI surface available to this user?
 *
 * Both gates. This is what the UI asks before rendering anything AI-shaped, so
 * an ordinary renter never meets a control that fails when pressed.
 */
export async function isAiBetaVisible(userId: string | null): Promise<boolean> {
  if (!isPropertyAiEnabled()) return false;
  return isAiBetaMember(userId);
}
