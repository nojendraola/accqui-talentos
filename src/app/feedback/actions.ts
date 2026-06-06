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

/**
 * Upvote a feature request by one. There's no atomic increment without an RPC,
 * so we read the current count and write count+1. A brief read-then-write race
 * could in theory drop a concurrent vote; for a low-traffic public board that's
 * an acceptable trade, and it keeps us on the existing schema (no new RPC).
 * Returns { ok, votes } — votes is the new count on success, or the best-known
 * count (0 if unknown) on failure so the client can reconcile.
 */
export async function upvoteFeatureRequest(
  id: string,
): Promise<{ ok: boolean; votes: number }> {
  if (!id) return { ok: false, votes: 0 };

  const supabase = supabaseAdmin();

  try {
    const { data: row, error: readErr } = await supabase
      .from("feature_requests")
      .select("votes")
      .eq("id", id)
      .maybeSingle();
    if (readErr) throw readErr;
    if (!row) return { ok: false, votes: 0 };

    const nextVotes = (row.votes ?? 0) + 1;

    const { data: updated, error: updateErr } = await supabase
      .from("feature_requests")
      .update({ votes: nextVotes })
      .eq("id", id)
      .select("votes")
      .single();
    if (updateErr) throw updateErr;

    revalidatePath("/feedback");
    return { ok: true, votes: updated.votes ?? nextVotes };
  } catch (err) {
    console.error("upvoteFeatureRequest error:", err);
    return { ok: false, votes: 0 };
  }
}
