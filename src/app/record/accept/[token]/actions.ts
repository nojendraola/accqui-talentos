"use server";

// Server action for the beta invite accept flow (/record/accept/[token]).
//
// Public action — any signed-in user may call it; the token itself is the
// credential. All validation (hash match, pending, unexpired, unrevoked,
// idempotent re-accept) lives in acceptBetaInvite. No role changes:
// access to /record IS the accepted invite row.

import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { acceptBetaInvite } from "@/lib/record/access";
import { logAudit } from "@/lib/audit";

export interface AcceptBetaResult {
  ok: boolean;
  message: string;
  redirectTo?: string;
}

export async function acceptBetaInviteAction(
  token: string,
): Promise<AcceptBetaResult> {
  if (!token || typeof token !== "string" || token.length < 16) {
    return { ok: false, message: "We don't recognise this invite link." };
  }

  // Must be signed in — accepted_by has to point at a real account.
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      message:
        "Sign in or create an account first, then open your invite link again.",
    };
  }

  const result = await acceptBetaInvite(token, user.id);

  if (result.ok) {
    await logAudit({
      action: "beta_invite_accept",
      entityType: "beta_invite",
      entityId: result.inviteId ?? null,
      actorId: user.id,
      actorEmail: user.email?.toLowerCase() ?? null,
    });
    revalidatePath("/record");
    return { ok: true, message: result.message, redirectTo: "/record" };
  }

  return { ok: false, message: result.message };
}
