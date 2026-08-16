// GET /api/v1/me — "who am I, as far as this app is concerned?"
// PATCH /api/v1/me — rename myself.
//
// ── THE SHAPE IS A DELIBERATE SUBSET, NOT AN OVERSIGHT ─────────────────────
// `profiles` is the RECRUITMENT product's table. It carries `role`,
// `university`, `city` and `avatar_url` alongside the two fields a renter's
// account screen needs. The read in `@/lib/account/profile` names `full_name`
// and `email` and nothing else, and this payload is typed to match, so adding a
// column to that table can never widen this response.
//
// `role` is the one worth stating outright: returning it would publish the
// hiring product's authorisation model to a renter client, which would then be
// tempted to branch on it. The renter app has no admin surface and must not
// learn that one exists.
//
// ── WHY EVERY QUERY IS SCOPED TO THE ACTOR ─────────────────────────────────
// `withActor` answers WHO is calling and nothing more. Both operations run on
// the service role, which bypasses RLS, so `.eq("id", userId)` inside the
// extracted functions is the entire access boundary — see that module. This
// route never accepts an id: there is no `?userId=`, no id in the body, and no
// path segment. "Me" is not a lookup key a client may supply.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import { z } from "zod";

import { ApiError, readJson, withActor } from "@/lib/api/v1/route";
import { ok } from "@/lib/api/v1/response";
import {
  PROFILE_NAME_MAX,
  PROFILE_NAME_MIN,
  type ProfileFailure,
  getOwnProfile,
  updateOwnProfileName,
} from "@/lib/account/profile";
import {
  type ConsentStatusEntry,
  getConsentStatusFor,
} from "@/lib/account/consent-store";
import { type AccountSetupState, computeSetupState } from "@/lib/account/consent";

// The service-role client and the Supabase SDK need the Node runtime.
export const runtime = "nodejs";

// Per-actor and read at request time. Never prerendered, never shared.
export const dynamic = "force-dynamic";

/**
 * The body's shape is the promise. Named so widening it is a deliberate edit to
 * a versioned contract rather than an incidental object-literal tweak.
 *
 * `fullName` is nullable because the column is: a person who signed in with a
 * provider that gave us no name genuinely has none. It is reported as `null`
 * rather than `""` so the client can tell "not set yet" from "set to empty" and
 * choose its own placeholder — the web page's `?? ""` is a rendering decision,
 * not the contract.
 */
type MePayload = {
  fullName: string | null;
  email: string;
  /**
   * The caller's current consent state — latest decision per type, with the
   * server-owned document version so the client can tell "agreed to the current
   * Terms" from "agreed to a superseded version". Additive: an older client that
   * reads only `{fullName, email}` is unaffected.
   */
  consents: ConsentStatusEntry[];
  /**
   * Server-computed account readiness — the AUTHORITY the iOS shell gates Home
   * on. Replaces the `createdAt === lastSignInAt` heuristic: a renter missing a
   * name or current consent is `setupReady: false` and belongs in setup, however
   * old their identity is.
   */
  setup: AccountSetupState;
};

export const GET = withActor(async (userId) => {
  const profile = await getOwnProfile(userId);
  if (!profile.ok) {
    throw refusalFor(profile.reason, "We couldn't load your account. Try again.");
  }

  const consents = await getConsentStatusFor(userId);
  if (!consents.ok) {
    // A query fault is ours, not a missing account — keep the session, report a
    // fault (never NOT_FOUND, which a native client reads as "signed out").
    throw new ApiError("INTERNAL", 500, "We couldn't load your account. Try again.");
  }

  const payload: MePayload = {
    ...profile.profile,
    consents: consents.status,
    setup: computeSetupState(profile.profile.fullName, consents.status),
  };
  return ok(payload);
});

/**
 * The only editable field, stated as a closed object.
 *
 * `.strict()` rather than a permissive parse: `email` and `role` are NOT
 * editable here, and an unknown key must be an explicit refusal instead of a
 * silent no-op. A client that sends `{ role: "admin" }` should learn that it was
 * rejected, not be left believing it worked. (The write itself never spreads
 * this object — see `updateOwnProfileName`.)
 */
const UpdateMeBody = z.object({ fullName: z.string() }).strict();

export const PATCH = withActor(async (userId, request) => {
  const parsed = UpdateMeBody.safeParse(await readJson(request));
  if (!parsed.success) {
    // The zod issue list is not returned. It names our field paths and echoes
    // the input back, and neither belongs in a published error body.
    throw ApiError.badRequest("Send a JSON body with a fullName string.");
  }

  // Trimmed BEFORE the length verdict, because trailing whitespace is not a
  // name: " a " would otherwise pass a min-2 check and store one character.
  const fullName = parsed.data.fullName.trim();
  if (fullName.length < PROFILE_NAME_MIN || fullName.length > PROFILE_NAME_MAX) {
    // Refused, not truncated. The legacy web action still truncates to keep its
    // behaviour identical, but a versioned API that stored something other than
    // what a client sent would be a contract no client could reason about.
    throw ApiError.badRequest(
      `Your name must be between ${PROFILE_NAME_MIN} and ${PROFILE_NAME_MAX} characters.`,
    );
  }

  const result = await updateOwnProfileName(userId, fullName);
  if (!result.ok) {
    throw refusalFor(result.reason, "We couldn't save your name. Try again.");
  }

  const consents = await getConsentStatusFor(userId);
  if (!consents.ok) {
    throw new ApiError("INTERNAL", 500, "We couldn't save your name. Try again.");
  }

  // 200, not 201: this edits the profile the caller already had. The stored row
  // (plus current consent state and recomputed readiness) is returned so the
  // client renders what was actually written rather than what it hoped it sent.
  const payload: MePayload = {
    ...result.profile,
    consents: consents.status,
    setup: computeSetupState(result.profile.fullName, consents.status),
  };
  return ok(payload);
});

/**
 * Translate a profile failure into the honest wire refusal.
 *
 * ── WHY A MISSING ROW IS 500 AND NOT 404 ───────────────────────────────────
 * `handle_new_user` inserts a profile for every `auth.users` row (migration
 * 0000), so a caller whose bearer token GoTrue has just verified always has one.
 * No row is therefore not "the thing you asked for does not exist" — it is our
 * provisioning invariant broken, which is precisely what INTERNAL means, and
 * retrying will not fix it (so not UNAVAILABLE either).
 *
 * The choice also matters to the client: NOT_FOUND on `/me` is the refusal a
 * native app is most likely to read as "this account is gone" and act on by
 * signing the person out — discarding a token Auth accepted seconds earlier. An
 * INTERNAL keeps the session and reports a fault that is genuinely ours.
 *
 * INVALID_NAME cannot be reached from here (the bounds are checked above) but is
 * mapped rather than folded into the 500, so it stays a 400 if the extracted
 * function ever tightens its own rule.
 */
function refusalFor(reason: ProfileFailure, message: string): ApiError {
  if (reason === "INVALID_NAME") {
    return ApiError.badRequest(
      `Your name must be between ${PROFILE_NAME_MIN} and ${PROFILE_NAME_MAX} characters.`,
    );
  }
  // No distinction on the wire between a query fault and a missing row: both are
  // "we broke", and which one it was is a fact about our database that a client
  // has no use for. The cause is already in the server log.
  return new ApiError("INTERNAL", 500, message);
}
