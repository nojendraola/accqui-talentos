// Admin dashboard overview — Server Component.
// Summary stat cards by status + the latest 10 submitted applications.
// Reads via supabaseServer() so RLS admin-read policies (is_admin()) are the
// guard; the layout has already verified the caller is an admin.
import Link from "next/link";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/constants/roles";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { ReadUnavailable } from "@/components/admin/ReadUnavailable";
import type { ApplicationStatus } from "@/lib/admin/status";

// Server-rendered on demand. This page reads Supabase, so prerendering it at
// build time requires credentials the build environment does not (and should not)
// have — an admin page baked into static HTML at build time is also the wrong
// shape regardless of env.
export const dynamic = "force-dynamic";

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
    total: total.error ? null : total.count,
    new: fresh.error ? null : fresh.count,
    shortlisted: shortlisted.error ? null : shortlisted.count,
    interview: interview.error ? null : interview.count,
    accepted: accepted.error ? null : accepted.count,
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

  // Every stat links to the surface where the admin can act on it. "In
  // interview" groups three statuses the single-status ?status= filter can't
  // express, so it links to the dedicated Interviews page instead.
  const cards: {
    label: string;
    value: number | null;
    href: string;
    /** Gold accent for the actionable queue (only when non-empty). */
    accent?: boolean;
    /** Span both columns on the smallest viewports so 5 cards don't orphan. */
    wide?: boolean;
  }[] = [
    { label: "Total applications", value: stats.total, href: "/admin/applications", wide: true },
    { label: "New", value: stats.new, href: "/admin/applications?status=new", accent: true },
    { label: "Shortlisted", value: stats.shortlisted, href: "/admin/applications?status=shortlisted" },
    { label: "In interview", value: stats.interview, href: "/admin/interviews" },
    { label: "Accepted", value: stats.accepted, href: "/admin/applications?status=accepted" },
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

      {/* Stat cards — each links to the filtered list it summarises. */}
      <section className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {cards.map((card) => (
          <Link
            key={card.label}
            href={card.href}
            className={[
              "rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)] transition-colors hover:border-[var(--brand-gold)]/40",
              card.wide ? "col-span-2 sm:col-span-1" : "",
              card.accent && card.value !== null && card.value > 0
                ? "border-l-2 border-l-[var(--brand-gold)]"
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <p className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
              {card.label}
            </p>
            <p className="mt-2 text-3xl font-semibold tabular-nums text-[var(--brand-navy)]">
              {card.value === null ? <span className="text-sm">Unavailable</span> : card.value}
            </p>
          </Link>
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

        {recent.error ? <ReadUnavailable subject="recent applications" /> : recentRows.length === 0 ? (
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
