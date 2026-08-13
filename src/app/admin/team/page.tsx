// /admin/team — the team page.
//
// Visible to any admin / super-admin (the layout already gates non-admins).
// Two surfaces in one page:
//   1. Current team — full list of admins + super-admins
//   2. Pending invites — list of admin_invites rows, with revoke + resend
//      buttons that only render for super-admins. The "Invite an admin"
//      form at the top is also super-admin-only.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { listTeamAction, listInvitesAction } from "./actions";
import { TeamPanel } from "@/components/admin/TeamPanel";

// Server-rendered on demand. This page reads Supabase, so prerendering it at
// build time requires credentials the build environment does not (and should not)
// have — an admin page baked into static HTML at build time is also the wrong
// shape regardless of env.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Team",
  robots: { index: false, follow: false },
};

export default async function AdminTeamPage() {
  // Resolve the current user's role to gate the invite/revoke controls.
  // (The actions also re-check on every call; this is purely for UI state.)
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/signin?next=/admin/team");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  const role = profile?.role;
  if (role !== "admin" && role !== "super_admin") {
    redirect("/portal");
  }
  const isSuperAdmin = role === "super_admin";

  // Server-fetch both lists in parallel.
  const [team, invites] = await Promise.all([
    listTeamAction(),
    listInvitesAction(),
  ]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Team
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Everyone with privileged access to Accqui.{" "}
          {isSuperAdmin
            ? "Only super-admins (you) can invite or revoke."
            : "Only super-admins can invite or revoke."}
        </p>
      </header>

      <TeamPanel
        team={team}
        invites={invites}
        isSuperAdmin={isSuperAdmin}
      />
    </div>
  );
}
