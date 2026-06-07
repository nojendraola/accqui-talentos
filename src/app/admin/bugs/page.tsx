// Bug reports triage — Admin Server Component.
// Lists all bug reports newest-first, with optional ?status= and ?severity=
// filter via searchParams. Summary counts by status at the top give the team
// a quick sense of the triage backlog. Triage controls (status + severity) are
// rendered via the client BugControls component which handles optimistic updates.
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { BugControls } from "@/components/admin/BugControls";
import type { Database } from "@/lib/supabase/types";

export const metadata: Metadata = { title: "Bug reports" };

// Force-dynamic so filter changes and status counts always reflect the latest data.
export const dynamic = "force-dynamic";

type BugStatus = Database["public"]["Enums"]["bug_status"];
type BugSeverity = Database["public"]["Enums"]["bug_severity"];

// ── Badge palette ────────────────────────────────────────────────────────────
// Calm admin tints — matching the StatusBadge style in the application pipeline.
type BadgeStyle = { bg: string; fg: string; ring: string };

const SEVERITY_BADGE: Record<BugSeverity, BadgeStyle> = {
  low:      { bg: "#F1F2F4", fg: "#5C6470", ring: "#D7DBE1" },
  medium:   { bg: "#FBF6E9", fg: "#7A5B12", ring: "#EAD9A8" },
  high:     { bg: "#FBF0E9", fg: "#8A4A1F", ring: "#EDD3BE" },
  critical: { bg: "#FBEDED", fg: "#8A2C2C", ring: "#EFC9C9" },
};

const SEVERITY_LABELS: Record<BugSeverity, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};

const STATUS_BADGE: Record<BugStatus, BadgeStyle> = {
  new:         { bg: "#EEF2FB", fg: "#1E3A6E", ring: "#C7D4ED" },
  triaged:     { bg: "#F0EEFB", fg: "#4B3B8F", ring: "#D6CFF0" },
  in_progress: { bg: "#FBF6E9", fg: "#7A5B12", ring: "#EAD9A8" },
  fixed:       { bg: "#EAF7EF", fg: "#1E6B40", ring: "#BFE6CD" },
  wont_fix:    { bg: "#F1F2F4", fg: "#5C6470", ring: "#D7DBE1" },
};

const STATUS_LABELS: Record<BugStatus, string> = {
  new: "New",
  triaged: "Triaged",
  in_progress: "In progress",
  fixed: "Fixed",
  wont_fix: "Won't fix",
};

const ALL_STATUSES: BugStatus[] = ["new", "triaged", "in_progress", "fixed", "wont_fix"];
const ALL_SEVERITIES: BugSeverity[] = ["low", "medium", "high", "critical"];

function isValidStatus(value: string): value is BugStatus {
  return (ALL_STATUSES as string[]).includes(value);
}

function isValidSeverity(value: string): value is BugSeverity {
  return (ALL_SEVERITIES as string[]).includes(value);
}

// ── Badge component (presentational, server-safe) ────────────────────────────
function Pill({ style, label }: { style: BadgeStyle; label: string }) {
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset"
      style={{
        backgroundColor: style.bg,
        color: style.fg,
        "--tw-ring-color": style.ring,
      } as React.CSSProperties}
    >
      {label}
    </span>
  );
}

// ── Filter chip ──────────────────────────────────────────────────────────────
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

// ── Date formatter ───────────────────────────────────────────────────────────
const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

// ── Page ─────────────────────────────────────────────────────────────────────
export default async function BugsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; severity?: string }>;
}) {
  const { status, severity } = await searchParams;

  const activeStatus = status && isValidStatus(status) ? status : undefined;
  const activeSeverity = severity && isValidSeverity(severity) ? severity : undefined;

  const supabase = await supabaseServer();

  // Admin RLS (is_admin()) allows selecting all bug_reports.
  // We read via supabaseServer so the session is properly used — the RLS policy
  // checks is_admin(), which is true for admin sessions.
  let query = supabase
    .from("bug_reports")
    .select("id, title, description, severity, status, email, url, created_at")
    .order("created_at", { ascending: false });

  if (activeStatus) query = query.eq("status", activeStatus);
  if (activeSeverity) query = query.eq("severity", activeSeverity);

  const { data, error } = await query;

  if (error) {
    console.error("admin/bugs read error:", error);
  }

  const reports = data ?? [];

  // ── Summary counts by status (always across the full, unfiltered data) ──
  // We run a separate count query so the summary pills always show totals
  // regardless of which filter is active.
  const { data: allRows } = await supabase
    .from("bug_reports")
    .select("status");

  const countByStatus: Record<BugStatus, number> = {
    new: 0,
    triaged: 0,
    in_progress: 0,
    fixed: 0,
    wont_fix: 0,
  };
  for (const row of allRows ?? []) {
    if (isValidStatus(row.status)) {
      countByStatus[row.status]++;
    }
  }

  // Build query strings preserving the other filter when setting one.
  function statusHref(s: BugStatus | null) {
    const params = new URLSearchParams();
    if (s) params.set("status", s);
    if (activeSeverity) params.set("severity", activeSeverity);
    const qs = params.toString();
    return `/admin/bugs${qs ? `?${qs}` : ""}`;
  }

  function severityHref(sv: BugSeverity | null) {
    const params = new URLSearchParams();
    if (activeStatus) params.set("status", activeStatus);
    if (sv) params.set("severity", sv);
    const qs = params.toString();
    return `/admin/bugs${qs ? `?${qs}` : ""}`;
  }

  return (
    <div className="space-y-8">
      {/* Page header */}
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Bug reports
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {reports.length} {reports.length === 1 ? "report" : "reports"}
          {activeStatus ? ` · ${STATUS_LABELS[activeStatus]}` : ""}
          {activeSeverity ? ` · ${SEVERITY_LABELS[activeSeverity]}` : ""}
        </p>
      </header>

      {/* Status summary counts */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {ALL_STATUSES.map((s) => {
          const style = STATUS_BADGE[s];
          const count = countByStatus[s];
          const isActive = activeStatus === s;
          return (
            <Link
              key={s}
              href={statusHref(isActive ? null : s)}
              aria-current={isActive ? "page" : undefined}
              className={[
                "rounded-[var(--radius-card)] border p-3 text-center transition-colors",
                isActive
                  ? "border-[var(--brand-navy)] bg-[var(--brand-cream-admin)] shadow-sm"
                  : "border-[var(--border)] bg-white hover:border-[var(--brand-navy)]/30 hover:bg-[var(--brand-cream-admin)]/40",
              ].join(" ")}
            >
              <div
                className="text-2xl font-semibold tabular-nums"
                style={{ color: style.fg }}
              >
                {count}
              </div>
              <div className="mt-0.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                {STATUS_LABELS[s]}
              </div>
            </Link>
          );
        })}
      </div>

      {/* Severity filter */}
      <div className="flex flex-wrap gap-2">
        <FilterChip
          label="All severities"
          href={severityHref(null)}
          active={!activeSeverity}
        />
        {ALL_SEVERITIES.map((sv) => (
          <FilterChip
            key={sv}
            label={SEVERITY_LABELS[sv]}
            href={severityHref(sv)}
            active={activeSeverity === sv}
          />
        ))}
      </div>

      {/* Reports list */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        {reports.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            No bug reports match this filter yet.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {reports.map((report) => (
              <li
                key={report.id}
                className="px-5 py-4 md:px-6 md:py-5 hover:bg-[var(--brand-cream-admin)]/50 transition-colors"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  {/* Left: title + meta */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill
                        style={SEVERITY_BADGE[report.severity as BugSeverity]}
                        label={SEVERITY_LABELS[report.severity as BugSeverity]}
                      />
                      <Pill
                        style={STATUS_BADGE[report.status as BugStatus]}
                        label={STATUS_LABELS[report.status as BugStatus]}
                      />
                    </div>

                    <p className="font-medium text-[var(--brand-ink-admin)] leading-snug">
                      {report.title}
                    </p>

                    {report.description && (
                      <p className="text-sm text-[var(--brand-gray-admin)] leading-relaxed line-clamp-2">
                        {report.description}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--brand-gray-admin)]">
                      <time dateTime={report.created_at}>
                        {dateFmt.format(new Date(report.created_at))}
                      </time>
                      {report.email && (
                        <span className="truncate max-w-[200px]">
                          {report.email}
                        </span>
                      )}
                      {report.url && (
                        <a
                          href={report.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline underline-offset-2 hover:text-[var(--brand-navy)] truncate max-w-[240px]"
                          title={report.url}
                        >
                          {/* Show only pathname + search for legibility */}
                          {(() => {
                            try {
                              const u = new URL(report.url);
                              return u.pathname + u.search || report.url;
                            } catch {
                              return report.url;
                            }
                          })()}
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Right: triage controls */}
                  <div className="sm:shrink-0 sm:pl-6">
                    <BugControls
                      reportId={report.id}
                      initialStatus={report.status as BugStatus}
                      initialSeverity={report.severity as BugSeverity}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
