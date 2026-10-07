import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { isApplicationStatus, type ApplicationStatus } from "./status";

export type AdminSearchParams = Record<string, string | string[] | undefined>;
export type ApplicationListContext = {
  status?: ApplicationStatus;
  q?: string;
  sort: "submitted" | "score";
  page?: number;
};

export const APPLICATION_PAGE_SIZE = 50;
export const SCORE_SORT_FETCH_CAP = 2000;

export function singleParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function applicationListContext(sp: AdminSearchParams): ApplicationListContext {
  const status = singleParam(sp.status);
  const page = Number(singleParam(sp.page) ?? "1");
  return {
    status: status && isApplicationStatus(status) ? status : undefined,
    q: (singleParam(sp.q) ?? "").trim().slice(0, 200) || undefined,
    sort: singleParam(sp.sort) === "score" ? "score" : "submitted",
    page: Number.isSafeInteger(page) && page >= 1 && page <= 1_000_000 ? page : 1,
  };
}

export function applicationContextSearch(ctx: ApplicationListContext): string {
  const sp = new URLSearchParams();
  if (ctx.status) sp.set("status", ctx.status);
  if (ctx.q) sp.set("q", ctx.q);
  if (ctx.sort === "score") sp.set("sort", "score");
  if (ctx.page && ctx.page > 1) sp.set("page", String(ctx.page));
  return sp.toString();
}

export function applicationsHref(ctx: ApplicationListContext): string {
  const qs = applicationContextSearch(ctx);
  return `/admin/applications${qs ? `?${qs}` : ""}`;
}

function searchFilter(term: string): string {
  const like = term.replace(/[\\%_]/g, (m) => `\\${m}`);
  const pattern = `"%${like.replace(/(["\\])/g, "\\$1")}%"`;
  return `full_name.ilike.${pattern},email.ilike.${pattern}`;
}

// Keep search AND adjacency explicit in one logical tree. The name/email OR
// must never widen the adjacent-record predicate.
export function applicationsQuery(
  db: SupabaseClient<Database>,
  ctx: ApplicationListContext,
  adjacency?: string,
) {
  let query = db.from("applicants")
    .select("id, full_name, email, role_interests, status, submitted_at", { count: "exact" })
    .eq("draft", false);
  if (ctx.status) query = query.eq("status", ctx.status);
  const search = ctx.q ? searchFilter(ctx.q) : undefined;
  if (search && adjacency) query = query.or(`and(or(${search}),or(${adjacency}))`);
  else if (search || adjacency) query = query.or((search || adjacency)!);
  return query;
}

export async function applicantScores(db: SupabaseClient<Database>, ids: string[]) {
  const scores = new Map<string, number | null>();
  // Keep URI length and each response below the normal response ceiling. Check
  // exact counts so even a lower configured ceiling cannot hide scored rows.
  for (let offset = 0; offset < ids.length; offset += 100) {
    const result = await db.from("candidate_scores")
      .select("applicant_id, total_score", { count: "exact" })
      .in("applicant_id", ids.slice(offset, offset + 100));
    if (result.error || result.count === null || result.count !== result.data?.length) {
      return { ok: false as const };
    }
    for (const row of result.data) scores.set(row.applicant_id, row.total_score);
  }
  return { ok: true as const, scores };
}

export async function rankedApplicantSample(db: SupabaseClient<Database>, ctx: ApplicationListContext) {
  const result = await applicationsQuery(db, ctx)
    .order("submitted_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: true })
    .limit(SCORE_SORT_FETCH_CAP);
  if (result.error || result.count === null || !result.data) return { ok: false as const };
  const scoreResult = await applicantScores(db, result.data.map((row) => row.id));
  if (!scoreResult.ok) return { ok: false as const };
  const rows = [...result.data].sort((a, b) => {
    const delta = (scoreResult.scores.get(b.id) ?? -1) - (scoreResult.scores.get(a.id) ?? -1);
    if (delta) return delta;
    const ta = a.submitted_at ? Date.parse(a.submitted_at) : -Infinity;
    const tb = b.submitted_at ? Date.parse(b.submitted_at) : -Infinity;
    if (ta !== tb) return ta > tb ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
  return { ok: true as const, rows, scores: scoreResult.scores, totalMatches: result.count };
}

export function inProgressSearch(q = "", country = ""): string {
  const sp = new URLSearchParams({ origin: "in-progress" });
  if (q.trim()) sp.set("q", q.trim().slice(0, 200));
  if (country) sp.set("country", country.slice(0, 100));
  return sp.toString();
}

export function inProgressHref(q = "", country = ""): string {
  const sp = new URLSearchParams(inProgressSearch(q, country));
  sp.delete("origin");
  const qs = sp.toString();
  return `/admin/applications/in-progress${qs ? `?${qs}` : ""}`;
}
