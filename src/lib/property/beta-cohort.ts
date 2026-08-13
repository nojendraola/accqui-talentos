import "server-only";

// The private-beta cohort. ONE mechanism, several consumers.
//
// ── WHY THIS MOVED OUT OF ai-beta.ts ───────────────────────────────────────
// The cohort started as an AI concern, so its resolution lived beside the AI
// flag. It now also gates the property-first Move-In entry, which has nothing
// to do with a model. Leaving it in `ai-beta.ts` would have meant either the
// property flow importing an AI module to ask a non-AI question, or — far worse
// — a second cohort table appearing because the first one looked AI-specific.
// Membership lives here; each feature ANDs it with its own flag.
//
// ── ONE CANONICAL IDENTITY: user_id ────────────────────────────────────────
// `beta_testers.user_id` decides membership. `email` is the ENROLMENT key,
// because `joinBeta` is a public action and people enrol before they have an
// account. The first authenticated resolution adopts the row — matches the
// account's email once, writes `user_id` — and from then on the email is never
// consulted again. One identity, one documented bridge, rather than two that
// can disagree. (They did: the reader filtered `user_id` while every writer set
// only `email`, so the predicate matched nobody and the gate silently denied
// every genuine tester.)

import { supabaseAdmin } from "@/lib/supabase/admin";

/**
 * `ilike` is a PATTERN match, and `%`/`_`/`\` in a stored email would make it
 * one. Escape them so this stays an exact, case-insensitive comparison — the
 * same thing the `lower(email)` unique index enforces on the write side.
 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Is this user in the private-beta cohort?
 *
 * Says nothing about whether any particular feature is switched on. Fails
 * closed on every unknown: no user, no row, an ambiguous match, or a query
 * error all resolve to false.
 */
export async function isBetaCohortMember(userId: string | null): Promise<boolean> {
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

  // Adopt it. Guarded on `user_id is null` so two concurrent resolutions cannot
  // both claim, and a failed adoption does not deny a genuine tester — the
  // membership answer is what the email match already told us.
  await db
    .from("beta_testers")
    .update({ user_id: userId })
    .eq("id", row.id)
    .is("user_id", null);

  return true;
}
