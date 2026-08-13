// Settings — Server Component stub. Shows the current admin's role and a
// placeholder for inviting admins. Full team management is a later phase.
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/constants/roles";

// Server-rendered on demand. This page reads Supabase, so prerendering it at
// build time requires credentials the build environment does not (and should not)
// have — an admin page baked into static HTML at build time is also the wrong
// shape regardless of env.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Settings" };

// Friendly labels for the user_role enum (ROLE_LABELS covers applicant role
// interests, not platform roles, so map the admin-relevant ones here).
const USER_ROLE_LABELS: Record<string, string> = {
  super_admin: "Super admin",
  admin: "Admin",
  applicant: "Applicant",
  contributor: "Contributor",
  ambassador: "Ambassador",
  beta_tester: "Beta tester",
  community_member: "Community member",
};

export default async function SettingsPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // The layout already guaranteed an admin session; this is just for display.
  const { data: profile } = user
    ? await supabase
        .from("profiles")
        .select("full_name, email, role")
        .eq("id", user.id)
        .maybeSingle()
    : { data: null };

  const roleLabel = profile
    ? (USER_ROLE_LABELS[profile.role] ?? ROLE_LABELS[profile.role] ?? profile.role)
    : "—";

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Settings
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Your account and team.
        </p>
      </header>

      <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <h2 className="mb-4 text-sm font-semibold text-[var(--brand-navy)]">
          Your account
        </h2>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
              Name
            </dt>
            <dd className="mt-1 text-sm text-[var(--brand-ink-admin)]">
              {profile?.full_name?.trim() || "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
              Email
            </dt>
            <dd className="mt-1 text-sm text-[var(--brand-ink-admin)]">
              {profile?.email || "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
              Role
            </dt>
            <dd className="mt-1">
              <span className="inline-flex items-center rounded-full bg-[var(--brand-gold)]/15 px-2.5 py-0.5 text-xs font-medium text-[var(--brand-navy)] ring-1 ring-inset ring-[var(--brand-gold)]/30">
                {roleLabel}
              </span>
            </dd>
          </div>
        </dl>
      </section>

      <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <h2 className="mb-2 text-sm font-semibold text-[var(--brand-navy)]">
          Invite admins
        </h2>
        <p className="mb-5 max-w-md text-sm text-[var(--brand-gray-admin)]">
          Inviting teammates to the admin pipeline is coming in the next phase.
        </p>
        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
          <input
            type="email"
            disabled
            placeholder="teammate@accqui.com"
            className="w-full cursor-not-allowed rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--brand-cream-admin)]/50 px-3 py-2 text-sm text-[var(--brand-gray-admin)] opacity-60 placeholder:text-[var(--brand-gray-admin)]/60 sm:max-w-xs"
            aria-label="Invitee email (coming soon)"
          />
          <button
            type="button"
            disabled
            aria-disabled="true"
            title="Inviting teammates is coming soon"
            className="cursor-not-allowed rounded-[var(--radius-md)] bg-[var(--brand-navy)]/30 px-4 py-2 text-sm font-medium text-white/50 opacity-60 transition-opacity"
          >
            Send invite
          </button>
        </div>
      </section>
    </div>
  );
}
