"use server";

// Server actions for the public BETA TESTER programme.
//
// The browser NEVER writes to beta_testers directly. It calls joinBeta(),
// which validates input server-side and writes with the service-role client
// (bypassing RLS). This mirrors the established pattern in
// src/app/join/apply/draft-actions.ts — more secure than opening a broad anon
// RLS policy (which we can't add right now anyway, with the Supabase MCP down).

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";

// Same permissive-but-sane email shape used across the public write actions.
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type BetaInsert = Database["public"]["Tables"]["beta_testers"]["Insert"];

/**
 * Opt an email into the beta programme. New testers join at the `bronze`
 * level; an existing row keeps its level and (optionally) refreshes the name.
 *
 * Upserts on the `email` unique constraint so a repeat sign-up is idempotent —
 * we never reset a tester's earned level or contribution counts.
 */
export async function joinBeta(
  email: string,
  fullName?: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const cleanEmail = (email ?? "").trim().toLowerCase();
  const cleanName = (fullName ?? "").trim();

  if (cleanEmail.length < 3 || cleanEmail.length > 254 || !EMAIL_RE.test(cleanEmail)) {
    return { ok: false, error: "Please enter a valid email." };
  }
  if (cleanName.length > 200) {
    return { ok: false, error: "That name's a little long — could you shorten it?" };
  }

  const supabase = supabaseAdmin();

  try {
    // onConflict: email keeps this idempotent. We only set full_name when one
    // was given, so re-joining never blanks a name the tester already gave us.
    // `level` is omitted entirely — the DB default ('bronze') applies to
    // genuinely new rows, while an existing tester's earned level is preserved.
    const betaRow: BetaInsert = {
      email: cleanEmail,
      ...(cleanName ? { full_name: cleanName } : {}),
      last_active: new Date().toISOString(),
    };
    const { error } = await supabase
      .from("beta_testers")
      .upsert(betaRow, { onConflict: "email", ignoreDuplicates: false });
    if (error) throw error;
    return { ok: true };
  } catch (err) {
    console.error("joinBeta error:", err);
    return { ok: false, error: "Couldn't add you just then. Give it another moment and try again." };
  }
}
