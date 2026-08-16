// The caller's OWN profile: read it, rename it. Nothing else, and nobody else's.
//
// ── WHY THIS MODULE EXISTS AT ALL ──────────────────────────────────────────
// The rename lived inside `updateOwnProfileNameAction` in
// `src/app/auth/actions.ts`, which resolves identity from the cookie session.
// The /v1 API cannot use that path — `src/lib/auth/actor.ts` explains at length
// why a cookie read there would authenticate exactly the cross-origin requests
// we must refuse — so the logic had to move somewhere both callers can reach it
// with an EXPLICIT userId.
//
// It could not move into `actions.ts` itself. Every exported async function in a
// `"use server"` module is a browser-invokable endpoint with caller-chosen
// arguments, so an exported `updateOwnProfileName(userId, name)` there would be
// a public "rename any profile" RPC — the precise opposite of what extracting it
// is for. Hence a plain server-only module.
//
// ── THE BOUNDARY IS `id = userId`, AND IT IS IN CODE ───────────────────────
// Both functions run on the SERVICE ROLE, which bypasses RLS (AGENTS.md). There
// is therefore no policy underneath to catch a missing predicate: the
// `.eq("id", userId)` in each query IS the authorization check. `userId` is
// always a verified identity — `resolveActor` for the API, `auth.getUser()` for
// the web action — and is never read from a request body.
//
// ── DISCLOSURE: `profiles` IS A RECRUITMENT TABLE ──────────────────────────
// It carries `role`, `university`, `city` and `avatar_url` from the hiring
// product. The renter app needs a name and an email, so those two columns are
// named explicitly and nothing else is selected. `select("*")` is forbidden
// here: it would hand a renter client the hiring product's authorisation model
// (`role`) plus personal data no account screen asked for, and it would keep
// doing so silently every time a column is added to the table.
import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";

/**
 * The bounds a display name must satisfy.
 *
 * Exported because the /v1 route refuses out-of-range input at the edge while
 * the legacy web action truncates to the same maximum (see
 * {@link updateOwnProfileName}); two hand-written copies of "200" would drift
 * into two different contracts for one column.
 */
export const PROFILE_NAME_MIN = 2;
export const PROFILE_NAME_MAX = 200;

/**
 * The one rule for what a display name is: trimmed, truncated to the column's
 * limit, and refused when what remains is too short. `null` means "not a name".
 *
 * Exported so the web action can apply it BEFORE resolving its cookie session —
 * that ordering is the legacy behaviour (an unusable name is reported as such
 * even to a signed-out caller) and reproducing it must not mean writing the
 * rule a second time.
 */
export function normalizeProfileName(raw: string | null | undefined): string | null {
  const name = (raw ?? "").trim().slice(0, PROFILE_NAME_MAX);
  return name.length < PROFILE_NAME_MIN ? null : name;
}

/** Exactly what a renter client is told about itself. Nothing else. */
export interface OwnProfile {
  /** Nullable in the schema, and reported as null — never coerced to "". */
  fullName: string | null;
  email: string;
}

/**
 * Why a profile operation refused.
 *
 * `NOT_PROVISIONED` is a broken invariant, not a normal outcome: the
 * `on_auth_user_created` trigger inserts a profile for every `auth.users` row
 * (migration 0000, `handle_new_user`), so a verified identity with no profile
 * row is our defect. Callers must translate it into "we broke", never into
 * "you do not exist" — see the route for why that distinction matters to a
 * native client holding a token Auth has just accepted.
 */
export type ProfileFailure =
  | "NOT_PROVISIONED"
  | "QUERY_FAILED"
  | "INVALID_NAME";

export type ProfileReadResult =
  | { ok: true; profile: OwnProfile }
  | { ok: false; reason: Extract<ProfileFailure, "NOT_PROVISIONED" | "QUERY_FAILED"> };

export type ProfileNameUpdateResult =
  | { ok: true; profile: OwnProfile }
  | { ok: false; reason: ProfileFailure };

/**
 * Read the caller's own profile.
 *
 * Returns a result union rather than a bare row or `null`, because the two
 * failure modes must not collapse: "the query broke" and "there is no row for a
 * verified user" are different facts, and a `null` return would let a caller
 * render an empty account screen for either. Neither failure carries the
 * driver's message — that string names tables and connection detail and must
 * never reach a response.
 */
export async function getOwnProfile(userId: string): Promise<ProfileReadResult> {
  const { data, error } = await supabaseAdmin()
    .from("profiles")
    // Explicit projection, never "*". See the disclosure note at the top.
    .select("full_name, email")
    // The authority check. Service role bypasses RLS, so this predicate is the
    // only thing standing between a caller and someone else's row.
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    console.error("[account] read own profile error:", error.message);
    return { ok: false, reason: "QUERY_FAILED" };
  }
  // `.maybeSingle()` gives `{ data: null, error: null }` for no row. Under the
  // service role that genuinely means the row is absent — there is no policy
  // that could be hiding it — so this is the provisioning invariant failing.
  if (!data) return { ok: false, reason: "NOT_PROVISIONED" };

  return { ok: true, profile: { fullName: data.full_name, email: data.email } };
}

/**
 * Update the caller's own display name.
 *
 * ── WHY THE UPDATE IS A LITERAL, NOT A SPREAD ──────────────────────────────
 * `.update({ full_name: name })` names the one editable column. Spreading a
 * validated body here would make every future field on this recruitment table —
 * `role` above all — writable by whatever a client learned to send, and
 * migration 0023 exists because self-writable `role` was a privilege escalation.
 * The trigger from 0023 does not protect this path: it exempts service-role
 * writes precisely because they are supposed to be gated in code.
 *
 * ── NORMALISATION IS PRESERVED, DELIBERATELY ───────────────────────────────
 * trim-then-truncate-to-200 is the legacy web behaviour and is kept byte for
 * byte so the action it was extracted from still answers identically. The /v1
 * route REFUSES an over-long name instead of relying on this truncation: a
 * versioned API that silently stores something other than what was sent is a
 * contract a client cannot reason about.
 */
export async function updateOwnProfileName(
  userId: string,
  rawName: string,
): Promise<ProfileNameUpdateResult> {
  const name = normalizeProfileName(rawName);
  if (name === null) return { ok: false, reason: "INVALID_NAME" };

  const { data, error } = await supabaseAdmin()
    .from("profiles")
    .update({ full_name: name })
    // Same authority check as the read, and for the same reason.
    .eq("id", userId)
    // Returning the row is how "no such profile" becomes visible at all: an
    // UPDATE matching zero rows is not an error, so without this the caller
    // would be told the rename succeeded when nothing was written.
    .select("full_name, email")
    .maybeSingle();

  if (error) {
    console.error("[account] update profile name error:", error.message);
    return { ok: false, reason: "QUERY_FAILED" };
  }
  if (!data) return { ok: false, reason: "NOT_PROVISIONED" };

  return { ok: true, profile: { fullName: data.full_name, email: data.email } };
}
