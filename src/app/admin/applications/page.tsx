// Applications pipeline list — Server Component (force-dynamic).
//
// searchParams drive every view so they stay shareable and bookmarkable:
//   ?q=      — case-insensitive match on full_name OR email (wildcards escaped)
//   ?status= — pipeline status filter (chips)
//   ?sort=   — submitted (default, newest first) | score (AI total, highest first)
//   ?page=   — 1-based, 50 rows per page (offset pagination; fine at ~500 rows)
//
// AI scores join in via a candidate_scores lookup (one row per applicant is
// guaranteed by migration 0016). Rows render through the ApplicantsTable
// client island so admins can multi-select for bulk actions; this page stays
// a Server Component and passes a minimal pre-formatted DTO down.
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { authorizeAdmin } from "@/lib/admin/guards";
import { ROLE_LABELS } from "@/lib/constants/roles";
import {
  ApplicantsTable,
  type ApplicantRow,
} from "@/components/admin/ApplicantsTable";
import {
  APPLICATION_STATUSES,
  STATUS_LABELS,
  isApplicationStatus,
  type ApplicationStatus,
} from "@/lib/admin/status";
import type { Database } from "@/lib/supabase/types";

export const metadata: Metadata = { title: "Applications" };

// The pipeline must always reflect the live database, never a cached render.
export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

// Safety cap for the in-memory score sort (and its scores lookup): far above
// the ~500-application scale this page is built for, far below anything that
// would strain a server render. Revisit before the pipeline outgrows it.
const SCORE_SORT_FETCH_CAP = 2000;

type SortKey = "submitted" | "score";

type ApplicantListRow = Pick<
  Database["public"]["Tables"]["applicants"]["Row"],
  "id" | "full_name" | "email" | "role_interests" | "status" | "submitted_at"
>;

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

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

// Escape LIKE wildcards (% _ \) so user input matches literally, then
// double-quote the pattern so PostgREST's or() parser treats commas, parens
// and quotes in the term as data. Inside a quoted value, `\"` and `\\` are
// the parser's own escapes — hence the second pass.
function ilikeOrPattern(term: string): string {
  const like = term.replace(/[\\%_]/g, (m) => `\\${m}`);
  return `"%${like.replace(/(["\\])/g, "\\$1")}%"`;
}

type ListContext = {
  status?: ApplicationStatus;
  q?: string;
  sort: SortKey;
  page?: number;
};

// Compose the canonical query string for a list view. Defaults are omitted so
// the unfiltered list keeps its clean /admin/applications URL.
function ctxSearch(ctx: ListContext): string {
  const sp = new URLSearchParams();
  if (ctx.status) sp.set("status", ctx.status);
  if (ctx.q) sp.set("q", ctx.q);
  if (ctx.sort !== "submitted") sp.set("sort", ctx.sort);
  if (ctx.page && ctx.page > 1) sp.set("page", String(ctx.page));
  return sp.toString();
}

function listHref(ctx: ListContext): string {
  const qs = ctxSearch(ctx);
  return qs ? `/admin/applications?${qs}` : "/admin/applications";
}

export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // The /admin layout gates the tree, but re-check here so this page never
  // depends on tree position alone.
  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const sp = await searchParams;
  const statusParam = firstParam(sp.status);
  const activeStatus =
    statusParam && isApplicationStatus(statusParam) ? statusParam : undefined;
  const q = (firstParam(sp.q) ?? "").trim().slice(0, 200) || undefined;
  const sort: SortKey = firstParam(sp.sort) === "score" ? "score" : "submitted";
  const pageParam = Number.parseInt(firstParam(sp.page) ?? "1", 10);
  const page = Number.isFinite(pageParam) && pageParam >= 1 ? pageParam : 1;
  const from = (page - 1) * PAGE_SIZE;

  const supabase = await supabaseServer();

  // Shared filter + canonical order (submitted DESC NULLS LAST, id ASC as a
  // stable tie-break so pagination never duplicates or drops rows).
  const buildQuery = () => {
    let query = supabase
      .from("applicants")
      .select("id, full_name, email, role_interests, status, submitted_at", {
        count: "exact",
      })
      .eq("draft", false);
    if (activeStatus) query = query.eq("status", activeStatus);
    if (q) {
      const pattern = ilikeOrPattern(q);
      query = query.or(`full_name.ilike.${pattern},email.ilike.${pattern}`);
    }
    return query
      .order("submitted_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: true });
  };

  let pageRows: ApplicantListRow[] = [];
  let total = 0;
  let readFailed = false;
  const scoreByApplicant = new Map<string, number | null>();

  if (sort === "score") {
    // Score sort: candidate_scores has one row per applicant (0016), but the
    // schema's PostgREST relationship metadata still reports to-many, so
    // ordering the parent by the embedded column isn't dependable. At this
    // scale we fetch the matching rows + all scores and sort in memory.
    const [rowsRes, scoresRes] = await Promise.all([
      buildQuery().limit(SCORE_SORT_FETCH_CAP),
      supabase
        .from("candidate_scores")
        .select("applicant_id, total_score")
        .limit(SCORE_SORT_FETCH_CAP),
    ]);
    if (rowsRes.error || scoresRes.error) {
      console.error(
        "admin/applications read error:",
        rowsRes.error ?? scoresRes.error,
      );
      readFailed = true;
    } else {
      for (const s of scoresRes.data ?? []) {
        scoreByApplicant.set(s.applicant_id, s.total_score);
      }
      const all = [...(rowsRes.data ?? [])];
      all.sort((a, b) => {
        // Highest score first; unscored applicants sink below 0-scored ones.
        const sa = scoreByApplicant.get(a.id) ?? -1;
        const sb = scoreByApplicant.get(b.id) ?? -1;
        if (sa !== sb) return sb - sa;
        // Tie-break mirrors the canonical order: newest submission, then id.
        const ta = a.submitted_at ?? "";
        const tb = b.submitted_at ?? "";
        if (ta !== tb) return ta < tb ? 1 : -1;
        return a.id < b.id ? -1 : 1;
      });
      total = rowsRes.count ?? all.length;
      pageRows = all.slice(from, from + PAGE_SIZE);
    }
  } else {
    const rowsRes = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (rowsRes.error) {
      console.error("admin/applications read error:", rowsRes.error);
      readFailed = true;
    } else {
      pageRows = rowsRes.data ?? [];
      total = rowsRes.count ?? pageRows.length;
      // Resolve AI scores for the visible rows in one query.
      if (pageRows.length > 0) {
        const scoresRes = await supabase
          .from("candidate_scores")
          .select("applicant_id, total_score")
          .in(
            "applicant_id",
            pageRows.map((r) => r.id),
          );
        if (scoresRes.error) {
          // A missing score column would silently misrepresent candidates —
          // treat it as a page-level failure rather than rendering dashes.
          console.error("admin/applications scores read error:", scoresRes.error);
          readFailed = true;
        } else {
          for (const s of scoresRes.data ?? []) {
            scoreByApplicant.set(s.applicant_id, s.total_score);
          }
        }
      }
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const ctx: ListContext = { status: activeStatus, q, sort };
  const detailSuffixQs = ctxSearch({ ...ctx, page });

  const tableRows: ApplicantRow[] = pageRows.map((row) => ({
    id: row.id,
    fullName: row.full_name || "Unnamed",
    email: row.email,
    roles: roleSummary(row.role_interests),
    status: row.status as ApplicationStatus,
    score: scoreByApplicant.get(row.id) ?? null,
    submitted: row.submitted_at
      ? dateFmt.format(new Date(row.submitted_at))
      : null,
    href: `/admin/applications/${row.id}${detailSuffixQs ? `?${detailSuffixQs}` : ""}`,
  }));

  const showFrom = pageRows.length > 0 ? from + 1 : 0;
  const showTo = from + pageRows.length;

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Applications
        </h1>
        {!readFailed && (
          <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
            {total} {total === 1 ? "application" : "applications"}
            {activeStatus ? ` · ${STATUS_LABELS[activeStatus]}` : ""}
            {q ? ` · matching “${q}”` : ""}
          </p>
        )}
      </header>

      {/* Search + sort */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Plain GET form: works without JS and keeps the URL shareable. */}
        <form
          method="get"
          action="/admin/applications"
          role="search"
          className="flex w-full max-w-md items-center gap-2"
        >
          {activeStatus && (
            <input type="hidden" name="status" value={activeStatus} />
          )}
          {sort !== "submitted" && (
            <input type="hidden" name="sort" value={sort} />
          )}
          <label htmlFor="applications-search" className="sr-only">
            Search by name or email
          </label>
          <input
            id="applications-search"
            type="search"
            name="q"
            defaultValue={q ?? ""}
            placeholder="Search name or email…"
            className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] placeholder:text-[var(--brand-gray-admin)] focus:border-[var(--brand-navy)]/40 focus:outline-none"
          />
          <button
            type="submit"
            className="shrink-0 cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-navy)]/20 bg-[var(--brand-navy)]/5 px-3.5 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-navy)]/10"
          >
            Search
          </button>
          {q && (
            <Link
              href={listHref({ status: activeStatus, sort })}
              className="shrink-0 text-xs font-medium text-[var(--brand-gray-admin)] transition-colors hover:text-[var(--brand-navy)]"
            >
              Clear
            </Link>
          )}
        </form>

        <div className="flex items-center gap-2">
          <span className="text-xs text-[var(--brand-gray-admin)]">Sort</span>
          <FilterChip
            label="Newest"
            href={listHref({ status: activeStatus, q, sort: "submitted" })}
            active={sort === "submitted"}
          />
          <FilterChip
            label="Top score"
            href={listHref({ status: activeStatus, q, sort: "score" })}
            active={sort === "score"}
          />
        </div>
      </div>

      {/* Status filter — chips preserve search + sort, and reset to page 1. */}
      <div className="flex flex-wrap gap-2">
        <FilterChip
          label="All"
          href={listHref({ q, sort })}
          active={!activeStatus}
        />
        {APPLICATION_STATUSES.map((s) => (
          <FilterChip
            key={s}
            label={STATUS_LABELS[s]}
            href={listHref({ status: s, q, sort })}
            active={activeStatus === s}
          />
        ))}
      </div>

      {readFailed ? (
        // A failed read must never masquerade as an empty pipeline.
        <div
          role="alert"
          className="rounded-[var(--radius-card)] border border-red-300 bg-red-50 p-6 text-sm text-red-800"
        >
          <strong>Couldn&apos;t load applications.</strong> The database read
          failed, so this page can&apos;t show the pipeline right now. Reload
          to retry. If this persists, check Supabase before assuming the list
          is empty.
        </div>
      ) : total === 0 ? (
        <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            {q
              ? "No applications match this search."
              : "No applications match this filter yet."}
          </p>
        </section>
      ) : pageRows.length === 0 ? (
        // Hand-edited ?page= beyond the end — point back rather than implying
        // the pipeline is empty.
        <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            This page is past the end of the results.{" "}
            <Link
              href={listHref(ctx)}
              className="font-medium text-[var(--brand-navy)] underline underline-offset-2 hover:text-[var(--brand-gold)]"
            >
              Back to the first page
            </Link>
            .
          </p>
        </section>
      ) : (
        <>
          <ApplicantsTable rows={tableRows} />

          {/* Pagination — links preserve search, status and sort. */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--brand-gray-admin)]">
            <p>
              Showing {showFrom} to {showTo} of {total}
            </p>
            <div className="flex items-center gap-2">
              {page > 1 ? (
                <FilterChip
                  label="← Previous"
                  href={listHref({ ...ctx, page: page - 1 })}
                  active={false}
                />
              ) : (
                <DisabledChip label="← Previous" />
              )}
              <span className="text-xs tabular-nums">
                Page {page} of {totalPages}
              </span>
              {page < totalPages ? (
                <FilterChip
                  label="Next →"
                  href={listHref({ ...ctx, page: page + 1 })}
                  active={false}
                />
              ) : (
                <DisabledChip label="Next →" />
              )}
            </div>
          </div>
        </>
      )}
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

function DisabledChip({ label }: { label: string }) {
  return (
    <span
      aria-disabled="true"
      className="flex min-h-[2.25rem] items-center rounded-full border border-[var(--border)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--brand-gray-admin)]/50"
    >
      {label}
    </span>
  );
}
