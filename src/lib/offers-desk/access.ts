import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { supabaseAdmin } from "@/lib/supabase/admin";

// Who may use the offers desk. Accqui admins and super admins may; so may
// anyone a super admin granted desk access to (offers_desk_staff), and a desk
// grant opens this desk ONLY: it is not a profiles.role, so /admin and every
// other admin feature still refuse them.
//
// Every server action calls this itself. A layout check alone would not stop a
// server action being called directly.

export type DeskRole = "super_admin" | "admin" | "desk";
export type DeskContext = { readonly userId: string; readonly role: DeskRole };
export type DeskAuth = { ok: true; ctx: DeskContext } | { ok: false; status: 401 | 403 };

/** The desk tables are not in the generated types yet, so they are read through an untyped client. */
export function deskDb(): SupabaseClient {
  return supabaseAdmin() as unknown as SupabaseClient;
}

export async function authorizeOffersDesk(): Promise<DeskAuth> {
  const current = await currentBrowserIdentity();
  if (!current.ok) return { ok: false, status: 401 };
  const userId = current.identity.userId;
  const db = deskDb();
  const { data: profile } = await db.from("profiles").select("role").eq("id", userId).maybeSingle();
  const role = (profile as { role?: string } | null)?.role;
  if (role === "super_admin" || role === "admin") return { ok: true, ctx: { userId, role } };
  const { data: grant } = await db.from("offers_desk_staff").select("user_id").eq("user_id", userId).is("revoked_at", null).maybeSingle();
  return grant ? { ok: true, ctx: { userId, role: "desk" } } : { ok: false, status: 403 };
}

export class DeskAccessError extends Error {
  constructor(readonly status: 401 | 403) {
    super(status === 401 ? "Please sign in again." : "You do not have access to the offers desk.");
  }
}

export async function requireOffersDesk(): Promise<DeskContext> {
  const auth = await authorizeOffersDesk();
  if (!auth.ok) throw new DeskAccessError(auth.status);
  return auth.ctx;
}

/** Granting desk access and voiding vouchers stay with super admins. */
export async function requireDeskSuperAdmin(): Promise<DeskContext> {
  const ctx = await requireOffersDesk();
  if (ctx.role !== "super_admin") throw new DeskAccessError(403);
  return ctx;
}
