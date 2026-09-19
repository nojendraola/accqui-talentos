// Server-only admin authorization helpers, shared by API route handlers and
// server actions. The DB has two privileged roles: `admin` and `super_admin`.
// The product's tiers map onto these: Founder + Super Admin -> `super_admin`
// (may APPROVE and SEND candidate feedback); Admin + Hiring Admin -> `admin`.
//
// Do NOT import this from a client component — it reads the user session.

import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { supabaseAdmin } from "@/lib/supabase/admin";

export type AdminRole = "admin" | "super_admin";

export interface AdminContext {
  userId: string;
  email: string;
  role: AdminRole;
}

// Discriminated result so route handlers can return the right HTTP status.
export type AdminAuth =
  | { ok: true; ctx: AdminContext }
  | { ok: false; status: 401 | 403; error: string };

async function resolve(): Promise<{
  userId: string | null;
  role: string;
  email: string;
}> {
  const current = await currentBrowserIdentity();
  if (!current.ok) return { userId: null, role: "", email: "" };
  const userId = current.identity.userId;

  const { data: profile } = await supabaseAdmin()
    .from("profiles")
    .select("role, email")
    .eq("id", userId)
    .maybeSingle();

  return {
    userId,
    role: profile?.role ?? "",
    email: profile?.email ?? "",
  };
}

/** Allow `admin` OR `super_admin`. Use for generate/edit/transcript/scorecard/decision. */
export async function authorizeAdmin(): Promise<AdminAuth> {
  const r = await resolve();
  if (!r.userId) return { ok: false, status: 401, error: "Not authenticated." };
  if (r.role !== "admin" && r.role !== "super_admin") {
    return { ok: false, status: 403, error: "Admin access required." };
  }
  return {
    ok: true,
    ctx: { userId: r.userId, email: r.email, role: r.role as AdminRole },
  };
}

/** Allow `super_admin` ONLY (Founder / Super Admin). Use for feedback approve + send. */
export async function authorizeSuperAdmin(): Promise<AdminAuth> {
  const r = await resolve();
  if (!r.userId) return { ok: false, status: 401, error: "Not authenticated." };
  if (r.role !== "super_admin") {
    return {
      ok: false,
      status: 403,
      error: "This action requires Founder / Super Admin access.",
    };
  }
  return {
    ok: true,
    ctx: { userId: r.userId, email: r.email, role: "super_admin" },
  };
}

/** Throwing variant for server actions. */
export async function requireAdmin(): Promise<AdminContext> {
  const auth = await authorizeAdmin();
  if (!auth.ok) throw new Error(auth.error);
  return auth.ctx;
}

/** Throwing variant for server actions that must be Founder / Super Admin. */
export async function requireSuperAdmin(): Promise<AdminContext> {
  const auth = await authorizeSuperAdmin();
  if (!auth.ok) throw new Error(auth.error);
  return auth.ctx;
}
