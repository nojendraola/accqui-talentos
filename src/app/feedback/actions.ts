"use server";

// Server actions for the public feature-request board.
//
// Following the established write pattern (see src/app/join/apply/draft-actions.ts):
// the browser NEVER writes to the database directly. It calls these actions,
// which validate input server-side and write with the service-role client
// (bypassing RLS). This is safer than opening broad anon write policies — and
// we can't add new policies right now anyway. Public *reads* go through the
// anon client in the page (an anon select policy already exists); only the
// writes (submit, upvote) are funnelled through here.

import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase/admin";

const TITLE_MIN = 3;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 2000;

/**
 * Submit a new feature request. Validates the title (3–200 chars) and an
 * optional description (≤ 2000 chars), then inserts a fresh row with the
 * default status 'new' and 0 votes. Returns { ok, error? }.
 */
export async function submitFeatureRequest(
  title: string,
  description: string,
): Promise<{ ok: boolean; error?: string }> {
  const cleanTitle = (title ?? "").trim();
  const cleanDescription = (description ?? "").trim();

  if (cleanTitle.length < TITLE_MIN) {
    return { ok: false, error: "Give it a title — a few words is plenty." };
  }
  if (cleanTitle.length > TITLE_MAX) {
    return { ok: false, error: `Titles are capped at ${TITLE_MAX} characters.` };
  }
  if (cleanDescription.length > DESCRIPTION_MAX) {
    return {
      ok: false,
      error: `That's a touch long — keep the detail under ${DESCRIPTION_MAX} characters.`,
    };
  }

  const supabase = supabaseAdmin();

  try {
    const { error } = await supabase.from("feature_requests").insert({
      title: cleanTitle,
      description: cleanDescription.length ? cleanDescription : null,
      status: "new",
      votes: 0,
    });
    if (error) throw error;

    // Refresh the board so the new request shows on the next read.
    revalidatePath("/feedback");
    return { ok: true };
  } catch (err) {
    console.error("submitFeatureRequest error:", err);
    return { ok: false, error: "Couldn't post that just now. Please try again." };
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Upvote a feature request by one — atomically, via the
 * `increment_feature_vote` Postgres RPC added in migration 0004. Concurrent
 * votes can no longer race (the previous read-then-write could drop one).
 *
 * Per-user deduplication is enforced client-side via LocalStorage in
 * VoteButton.tsx — this server action protects integrity (atomicity, valid
 * id) but does not enforce one-vote-per-user. Adding that here would require
 * a per-user-vote tracking table (server-side identity) which the public
 * board intentionally doesn't have. The LocalStorage guard is enough for the
 * low-stakes internal board today.
 *
 * Returns { ok, votes } — votes is the new count on success, or 0 on failure.
 */
export async function upvoteFeatureRequest(
  id: string,
): Promise<{ ok: boolean; votes: number }> {
  if (!id || !UUID_RE.test(id)) return { ok: false, votes: 0 };

  const supabase = supabaseAdmin();

  try {
    // Atomic single-statement increment via the SECURITY DEFINER RPC.
    // Returns the new vote count, or throws "no_data_found" if the id is unknown.
    const { data, error } = await supabase.rpc("increment_feature_vote", {
      request_id: id,
    });
    if (error) throw error;
    const next = typeof data === "number" ? data : 0;

    revalidatePath("/feedback");
    return { ok: true, votes: next };
  } catch (err) {
    console.error("upvoteFeatureRequest error:", err);
    return { ok: false, votes: 0 };
  }
}
