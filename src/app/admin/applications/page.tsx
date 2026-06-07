// Applications pipeline list — Server Component.
// Submitted applicants (draft=false), newest first, with an optional
// ?status= filter. AI score is joined in via a separate candidate_scores
// query keyed by applicant_id (the schema has no FK relationship defined for
// PostgREST embedding, so we resolve it ourselves).
import Link from "next/link";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/constants/roles";
import { StatusBadge } from "@/components/admin/StatusBadge";
import {
  APPLICATION_STATUSES,
  STATUS_LABELS,
  isApplicationStatus,
  type ApplicationStatus,
} from "@/lib/admin/status";

export const metadata: Metadata = { title: "Applications" };

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function roleSummary(roleInterests: string[] | null): string {
  const ids = (roleInterests ?? []).filter(Boolean);
  if (ids.length === 0) return "—";
  return ids.map((id) => ROLE_LABELS[id] ?? id).join(", ");
}

export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status } = await searchParams;
  const activeStatus = status && isApplicationStatus(status) ? status : undefined;

  const supabase = await supabaseServer();

  let query = supabase
    .from("applicants")
    .select("id, full_name, email, role_interests, status, submitted_at")
    .eq("draft", false)
    .order("submitted_at", { ascending: false, nullsFirst: false });

  if (activeStatus) query = query.eq("status", activeStatus);

  const { data: applicants } = await query;
  const rows = applicants ?? [];

  // Resolve AI scores for the visible rows in one query.
  const scoreByApplicant = new Map<string, number | null>();
  if (rows.length > 0) {
    const { data: scores } = await supabase
      .from("candidate_scores")
      .select("applicant_id, total_score")
      .in(
        "applicant_id",
        rows.map((r) => r.id),
      );
    for (const s of scores ?? []) scoreByApplicant.set(s.applicant_id, s.total_score);
  }

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Applications
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {rows.length} {rows.length === 1 ? "application" : "applications"}
          {activeStatus ? ` · ${STATUS_LABELS[activeStatus]}` : ""}
        </p>
      </header>

      {/* Status filter */}
      <div className="flex flex-wrap gap-2">
        <FilterChip label="All" href="/admin/applications" active={!activeStatus} />
        {APPLICATION_STATUSES.map((s) => (
          <FilterChip
            key={s}
            label={STATUS_LABELS[s]}
            href={`/admin/applications?status=${s}`}
            active={activeStatus === s}
          />
        ))}
      </div>

      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        {rows.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            No applications match this filter yet.
          </p>
        ) : (
          /* Phase 4 audit fix: wrap the table in overflow-x-auto so it
             scrolls horizontally on narrow admin mobile widths instead of
             being clipped by the parent's overflow-hidden. */
          <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm min-w-[640px]">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                <th className="px-6 py-3 font-medium">Candidate</th>
                <th className="hidden px-4 py-3 font-medium md:table-cell">Role(s)</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="hidden px-4 py-3 text-right font-medium sm:table-cell">
                  AI score
                </th>
                <th className="hidden px-6 py-3 text-right font-medium lg:table-cell">
                  Submitted
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((row) => {
                const score = scoreByApplicant.get(row.id);
                return (
                  <tr
                    key={row.id}
                    className="group cursor-pointer transition-colors hover:bg-[var(--brand-cream-admin)]/60"
                  >
                    <td className="px-6 py-3.5">
                      <Link
                        href={`/admin/applications/${row.id}`}
                        className="block"
                      >
                        <span className="font-medium text-[var(--brand-ink-admin)] group-hover:text-[var(--brand-navy)]">
                          {row.full_name || "Unnamed"}
                        </span>
                        <span className="block truncate text-xs text-[var(--brand-gray-admin)]">
                          {row.email}
                        </span>
                      </Link>
                    </td>
                    <td className="hidden px-4 py-3.5 text-[var(--brand-gray-admin)] md:table-cell">
                      <Link
                        href={`/admin/applications/${row.id}`}
                        className="block"
                        tabIndex={-1}
                        aria-hidden="true"
                      >
                        {roleSummary(row.role_interests)}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5">
                      <Link
                        href={`/admin/applications/${row.id}`}
                        className="block"
                        tabIndex={-1}
                        aria-hidden="true"
                      >
                        <StatusBadge status={row.status as ApplicationStatus} />
                      </Link>
                    </td>
                    <td className="hidden px-4 py-3.5 text-right tabular-nums sm:table-cell">
                      <Link
                        href={`/admin/applications/${row.id}`}
                        className="block"
                        tabIndex={-1}
                        aria-hidden="true"
                      >
                        {score != null ? (
                          <span className="font-medium text-[var(--brand-navy)]">
                            {score}
                          </span>
                        ) : (
                          <span className="text-[var(--brand-gray-admin)]">—</span>
                        )}
                      </Link>
                    </td>
                    <td className="hidden px-6 py-3.5 text-right text-xs text-[var(--brand-gray-admin)] lg:table-cell">
                      <Link
                        href={`/admin/applications/${row.id}`}
                        className="block"
                        tabIndex={-1}
                        aria-hidden="true"
                      >
                        {row.submitted_at
                          ? dateFmt.format(new Date(row.submitted_at))
                          : "—"}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
      </section>
    </div>
  );
}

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
