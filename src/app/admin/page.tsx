// Admin dashboard overview — Server Component.
// Summary stat cards by status + the latest 10 submitted applications.
// Reads via supabaseServer() so RLS admin-read policies (is_admin()) are the
// guard; the layout has already verified the caller is an admin.
import Link from "next/link";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/constants/roles";
import { StatusBadge } from "@/components/admin/StatusBadge";
import type { ApplicationStatus } from "@/lib/admin/status";

export const metadata: Metadata = { title: "Dashboard" };

// Treat draft=false rows as real applications throughout the dashboard.
async function getStats(supabase: Awaited<ReturnType<typeof supabaseServer>>) {
  const base = () => supabase.from("applicants").select("*", { count: "exact", head: true }).eq("draft", false);

  const [total, fresh, shortlisted, interview, accepted] = await Promise.all([
    base(),
    base().eq("status", "new"),
    base().eq("status", "shortlisted"),
    // "Interview" groups the interview-stage statuses.
    base().in("status", ["interview_invited", "interview_booked", "interview_complete"]),
    base().eq("status", "accepted"),
  ]);

  return {
    total: total.count ?? 0,
    new: fresh.count ?? 0,
    shortlisted: shortlisted.count ?? 0,
    interview: interview.count ?? 0,
    accepted: accepted.count ?? 0,
  };
}

function roleSummary(roleInterests: string[] | null): string {
  const ids = (roleInterests ?? []).filter(Boolean);
  if (ids.length === 0) return "—";
  return ids.map((id) => ROLE_LABELS[id] ?? id).join(", ");
}

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export default async function AdminDashboardPage() {
  const supabase = await supabaseServer();

  const [stats, recent] = await Promise.all([
    getStats(supabase),
    supabase
      .from("applicants")
      .select("id, full_name, email, role_interests, status, submitted_at")
      .eq("draft", false)
      .order("submitted_at", { ascending: false, nullsFirst: false })
      .limit(10),
  ]);

  const recentRows = recent.data ?? [];

  const cards: { label: string; value: number; hint?: string }[] = [
    { label: "Total applications", value: stats.total },
    { label: "New", value: stats.new },
    { label: "Shortlisted", value: stats.shortlisted },
    { label: "In interview", value: stats.interview },
    { label: "Accepted", value: stats.accepted },
  ];

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Dashboard
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          A calm overview of the pipeline.
        </p>
      </header>

      {/* Stat cards */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {cards.map((card) => (
          <div
            key={card.label}
            className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
          >
            <p className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
              {card.label}
            </p>
            <p className="mt-2 text-3xl font-semibold tabular-nums text-[var(--brand-navy)]">
              {card.value}
            </p>
          </div>
        ))}
      </section>

      {/* Recent applications */}
      <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="flex items-center justify-between px-6 py-4">
          <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
            Recent applications
          </h2>
          <Link
            href="/admin/applications"
            className="text-xs font-medium text-[var(--brand-gold)] hover:underline"
          >
            View all →
          </Link>
        </div>

        {recentRows.length === 0 ? (
          <p className="px-6 pb-6 text-sm text-[var(--brand-gray-admin)]">
            No applications submitted yet.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {recentRows.map((row) => (
              <li key={row.id}>
                <Link
                  href={`/admin/applications/${row.id}`}
                  className="flex items-center justify-between gap-4 px-6 py-3.5 transition-colors hover:bg-[var(--brand-cream-admin)]/60"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--brand-ink-admin)]">
                      {row.full_name || row.email}
                    </p>
                    <p className="truncate text-xs text-[var(--brand-gray-admin)]">
                      {roleSummary(row.role_interests)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-4">
                    <StatusBadge status={row.status as ApplicationStatus} />
                    <span className="hidden w-24 text-right text-xs text-[var(--brand-gray-admin)] sm:inline">
                      {row.submitted_at
                        ? dateFmt.format(new Date(row.submitted_at))
                        : "—"}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
