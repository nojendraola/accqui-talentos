// Ambassador list — Server Component.
// Displays all university ambassadors with a university-grouped summary at the
// top and a filterable table below. The ?active= searchParam (Next 15 async
// Promise) lets admins narrow to active or inactive cohorts.
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { AmbassadorControls } from "@/components/admin/AmbassadorControls";

// Server-rendered on demand. This page reads Supabase, so prerendering it at
// build time requires credentials the build environment does not (and should not)
// have — an admin page baked into static HTML at build time is also the wrong
// shape regardless of env.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Ambassadors" };

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

// ── Types ─────────────────────────────────────────────────────────────────────

type AmbassadorRow = {
  id: string;
  full_name: string;
  email: string;
  university: string;
  referrals_count: number;
  events_hosted: number;
  active: boolean;
  joined_at: string;
};

type UniversityStat = {
  university: string;
  count: number;
  totalReferrals: number;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Aggregate ambassadors by university, sorted by count descending. */
function groupByUniversity(rows: AmbassadorRow[]): UniversityStat[] {
  const map = new Map<string, UniversityStat>();
  for (const row of rows) {
    const key = row.university;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      existing.totalReferrals += row.referrals_count;
    } else {
      map.set(key, {
        university: key,
        count: 1,
        totalReferrals: row.referrals_count,
      });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

// ── Active badge ──────────────────────────────────────────────────────────────

function ActiveBadge({ active }: { active: boolean }) {
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset"
      style={
        active
          ? ({
              backgroundColor: "#EAF7EF",
              color: "#1E6B40",
              "--tw-ring-color": "#BFE6CD",
            } as React.CSSProperties)
          : ({
              backgroundColor: "#F1F2F4",
              color: "#5C6470",
              "--tw-ring-color": "#D7DBE1",
            } as React.CSSProperties)
      }
    >
      {active ? "Active" : "Inactive"}
    </span>
  );
}

// ── Filter chips ──────────────────────────────────────────────────────────────

function FilterChip({
  label,
  href,
  active,
}: {
  label: string;
  href: string;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={[
        "rounded-full min-h-[2.25rem] flex items-center px-3 py-1.5 text-xs font-medium transition-colors",
        active
          ? "bg-[var(--brand-navy)] text-[var(--brand-cream-admin)]"
          : "border border-[var(--border)] bg-white text-[var(--brand-gray-admin)] hover:border-[var(--brand-navy)]/30 hover:text-[var(--brand-navy)]",
      ].join(" ")}
    >
      {label}
    </Link>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function AmbassadorsPage({
  searchParams,
}: {
  // Next 15: searchParams is a Promise — must be awaited before reading.
  searchParams: Promise<{ active?: string }>;
}) {
  const { active: activeParam } = await searchParams;

  // Normalise the ?active= filter: "true" → true, "false" → false, absent → all.
  const activeFilter: boolean | undefined =
    activeParam === "true" ? true : activeParam === "false" ? false : undefined;

  const supabase = await supabaseServer();

  let query = supabase
    .from("ambassadors")
    .select(
      "id, full_name, email, university, referrals_count, events_hosted, active, joined_at",
    )
    .order("joined_at", { ascending: false });

  if (activeFilter !== undefined) {
    query = query.eq("active", activeFilter);
  }

  const { data } = await query;
  const rows: AmbassadorRow[] = data ?? [];

  // University summary is always computed from the unfiltered visible set so the
  // breakdown reflects whatever the current filter shows (totals are still useful
  // when scoped to active/inactive cohorts).
  const universityStats = groupByUniversity(rows);

  const totalReferrals = rows.reduce((sum, r) => sum + r.referrals_count, 0);
  const totalEvents = rows.reduce((sum, r) => sum + r.events_hosted, 0);
  const activeCount = rows.filter((r) => r.active).length;

  return (
    <div className="space-y-8">
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Ambassadors
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {rows.length} {rows.length === 1 ? "ambassador" : "ambassadors"}
          {activeFilter !== undefined
            ? activeFilter
              ? " · Active"
              : " · Inactive"
            : ""}
        </p>
      </header>

      {/* ── Summary stats ──────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Total", value: rows.length },
          { label: "Active", value: activeCount },
          { label: "Referrals", value: totalReferrals },
          { label: "Events hosted", value: totalEvents },
        ].map(({ label, value }) => (
          <div
            key={label}
            className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
          >
            <p className="text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
              {label}
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--brand-navy)]">
              {value}
            </p>
          </div>
        ))}
      </div>

      {/* ── University breakdown ────────────────────────────────────────────── */}
      {universityStats.length > 0 && (
        <section
          aria-label="By university"
          className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
        >
          <div className="border-b border-[var(--border)] px-6 py-3.5">
            <h2 className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
              By university
            </h2>
          </div>
          <ul className="divide-y divide-[var(--border)]">
            {universityStats.map((stat) => (
              <li
                key={stat.university}
                className="flex items-center justify-between gap-4 px-6 py-3"
              >
                <span className="text-sm font-medium text-[var(--brand-ink-admin)]">
                  {stat.university}
                </span>
                <div className="flex items-center gap-5 text-xs tabular-nums text-[var(--brand-gray-admin)]">
                  <span>
                    <span className="font-semibold text-[var(--brand-navy)]">
                      {stat.count}
                    </span>{" "}
                    {stat.count === 1 ? "ambassador" : "ambassadors"}
                  </span>
                  <span>
                    <span className="font-semibold text-[var(--brand-navy)]">
                      {stat.totalReferrals}
                    </span>{" "}
                    {stat.totalReferrals === 1 ? "referral" : "referrals"}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── Active filter ───────────────────────────────────────────────────── */}
      <div className="flex flex-wrap gap-2">
        <FilterChip
          label="All"
          href="/admin/ambassadors"
          active={activeFilter === undefined}
        />
        <FilterChip
          label="Active"
          href="/admin/ambassadors?active=true"
          active={activeFilter === true}
        />
        <FilterChip
          label="Inactive"
          href="/admin/ambassadors?active=false"
          active={activeFilter === false}
        />
      </div>

      {/* ── Ambassador table ─────────────────────────────────────────────────── */}
      <section
        aria-label="Ambassador list"
        className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
      >
        {rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-sm font-medium text-[var(--brand-ink-admin)]">
              No ambassadors here yet.
            </p>
            <p className="mt-1 text-xs text-[var(--brand-gray-admin)]">
              {activeFilter !== undefined
                ? "Try switching the filter above."
                : "Ambassadors will appear here once they join the programme."}
            </p>
          </div>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                <th className="px-6 py-3 font-medium">Ambassador</th>
                <th className="hidden px-4 py-3 font-medium md:table-cell">
                  University
                </th>
                <th className="hidden px-4 py-3 text-right font-medium sm:table-cell">
                  Referrals
                </th>
                <th className="hidden px-4 py-3 text-right font-medium lg:table-cell">
                  Events
                </th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="hidden px-4 py-3 text-right font-medium lg:table-cell">
                  Joined
                </th>
                {/* Toggle column — no heading text, described by aria-label on each button */}
                <th className="px-6 py-3 font-medium">
                  <span className="sr-only">Active toggle</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="group transition-colors hover:bg-[var(--brand-cream-admin)]/60"
                >
                  {/* Name + email */}
                  <td className="px-6 py-3.5">
                    <span className="block font-medium text-[var(--brand-ink-admin)]">
                      {row.full_name || "Unnamed"}
                    </span>
                    <span className="block truncate text-xs text-[var(--brand-gray-admin)]">
                      {row.email}
                    </span>
                  </td>

                  {/* University */}
                  <td className="hidden px-4 py-3.5 text-[var(--brand-gray-admin)] md:table-cell">
                    {row.university}
                  </td>

                  {/* Referrals */}
                  <td className="hidden px-4 py-3.5 text-right tabular-nums sm:table-cell">
                    <span className="font-medium text-[var(--brand-navy)]">
                      {row.referrals_count}
                    </span>
                  </td>

                  {/* Events hosted */}
                  <td className="hidden px-4 py-3.5 text-right tabular-nums lg:table-cell">
                    <span className="font-medium text-[var(--brand-navy)]">
                      {row.events_hosted}
                    </span>
                  </td>

                  {/* Active badge */}
                  <td className="px-4 py-3.5">
                    <ActiveBadge active={row.active} />
                  </td>

                  {/* Joined date */}
                  <td className="hidden px-4 py-3.5 text-right text-xs text-[var(--brand-gray-admin)] lg:table-cell">
                    {dateFmt.format(new Date(row.joined_at))}
                  </td>

                  {/* Toggle — client island for optimistic interactivity */}
                  <td className="px-6 py-3.5 text-right">
                    <AmbassadorControls
                      ambassadorId={row.id}
                      initialActive={row.active}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
