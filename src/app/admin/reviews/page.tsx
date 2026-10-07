// Renting reviews dashboard — the founder's view of what renters told us.
// Server Component.
//
// This page answers one question in ten seconds: what is the real problem, and
// what should we build first. It reads every review submission and every
// per-dimension review, then renders the shape of it — the biggest frustration,
// how each dimension scores, where it hurts geographically, the student split.
// Below the aggregates, an "All reviews" list lets the founder search, filter,
// and sort every submission. The aggregate panels stay anonymous; the list
// shows each writer's name and links to the full private submission (name,
// email, address, and every word) at /admin/reviews/[id], admin only. Public
// display always stays anonymised.
//
// Reads use supabaseAdmin() (service role, bypasses RLS) because these are
// cross-row aggregates; the /admin layout gates the tree and we re-check
// authorizeAdmin() here since the read bypasses RLS.
//
// Three read outcomes are handled distinctly so we never show a misleading
// zero: the reviews tables not existing yet (migration 0022 pending) renders a
// calm "not available yet" state; any OTHER read failure renders an honest
// error; a clean read with no rows renders the ordinary empty state.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { reviewContextSearch } from "@/lib/admin/reviews-query";

export const metadata: Metadata = { title: "Reviews" };

// Always fresh — the "this week" window is derived from the server's clock.
export const dynamic = "force-dynamic";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Heads only — a founder reads the top of each list, not the long tail.
const TOP_AREAS = 8;
const TOP_UNIS = 6;
// Cap on rendered table rows (the count line flags when it bites). Distinct
// from the FETCH caps below: LIST_CAP bounds how many rows we *paint*, the
// FETCH caps bound how many rows we *read*.
const LIST_CAP = 200;

// PostgREST silently truncates an unordered, unbounded select at its server
// max-rows. We fetch with an explicit high cap + a stable order so that (a)
// aggregates and search stay complete well past current scale, and (b) if the
// cap is ever hit, which rows survive is deterministic (newest-first), matching
// the applications dashboard's pattern. Each submission fans out to <=4 review
// rows, so the reviews cap is proportionally larger.
const SUBMISSIONS_FETCH_CAP = 5000;
const REVIEWS_FETCH_CAP = 20000;

const numberFmt = new Intl.NumberFormat("en-GB");

// Compact date for the reviews table (e.g. "02 Aug"). Parsing an ISO string is
// pure; only argument-less `new Date()` / Date.now() are non-deterministic.
const dateShort = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
});

// Null/empty/whitespace collapses to one honest bucket rather than being
// dropped or split by casing/whitespace.
const NOT_GIVEN = "Not given";

// The four per-dimension review kinds, plus a friendly label for each.
const DIMENSIONS = [
  { kind: "landlord", label: "Landlord" },
  { kind: "agent", label: "Letting agent" },
  { kind: "property", label: "Property" },
  { kind: "area", label: "Area" },
] as const;
type DimensionKind = (typeof DIMENSIONS)[number]["kind"];

// The columns we read. The aggregate panels stay anonymous; the "All reviews"
// list additionally uses contact_name (to show who wrote it) and reviewing_who
// (a filter) and links each row to the full private detail at
// /admin/reviews/[id]. contact_email / postcode / address are never read here.
interface SubmissionRow {
  id: string;
  contact_name: string | null;
  reviewing_who: string | null;
  frustration: string | null;
  property_area: string | null;
  is_student: boolean | null;
  university: string | null;
  overall_title: string | null;
  overall_rating: number | null;
  consent_giveaway: boolean | null;
  deposit_returned: string | null;
  rent_again: string | null;
  rent_amount: string | null;
  stay_length: string | null;
  created_at: string;
}
interface ReviewRow {
  submission_id: string;
  kind: string;
  rating: number | null;
  subject_name: string | null;
  body: string | null;
}

/** Trimmed display label; empty → "Not given". */
function label(raw: string | null): string {
  const trimmed = (raw ?? "").trim();
  return trimmed === "" ? NOT_GIVEN : trimmed;
}

/** Mean of the non-null, positive ratings; null when there is nothing to average. */
function average(values: Array<number | null | undefined>): number | null {
  const nums = values.filter(
    (v): v is number => typeof v === "number" && v > 0,
  );
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

/** Rating → severity bucket. Lower means it hurts more. */
type Tone = "bad" | "warn" | "good";
function toneOf(avg: number | null): Tone {
  if (avg === null) return "warn";
  if (avg < 3) return "bad";
  if (avg < 3.5) return "warn";
  return "good";
}
const TONE_TEXT: Record<Tone, string> = {
  bad: "text-red-600",
  warn: "text-amber-600",
  good: "text-green-600",
};
const TONE_PILL: Record<Tone, string> = {
  bad: "bg-red-50 text-red-700",
  warn: "bg-amber-50 text-amber-700",
  good: "bg-green-50 text-green-700",
};

/**
 * A supabase read fails with an "undefined table" error when migration 0022
 * hasn't been run yet. That is the ONE failure we treat as a calm pending
 * state; every other failure is a real error we must surface honestly. PG
 * raises 42P01; PostgREST usually re-surfaces it as PGRST205 with a "Could not
 * find the table … in the schema cache" message, so we match on both the codes
 * and the message text to stay robust across supabase-js versions.
 */
function isMissingTableError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  if (code === "42P01" || code === "PGRST205" || code === "PGRST200") {
    return true;
  }
  const msg = (error.message ?? "").toLowerCase();
  return (
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}

function PageHeader() {
  return (
    <header>
      <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
        Insights
      </p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
        Renting reviews
      </h1>
      <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
        Every review, every rating, and where renting hurts most, so you can see
        the real problem and what to build next.
      </p>
    </header>
  );
}

function ErrorState({ detail }: { detail: string }) {
  return (
    <div className="space-y-8">
      <PageHeader />
      <div
        role="alert"
        className="rounded-[var(--radius-card)] border border-red-300 bg-red-50 p-6 text-sm text-red-800"
      >
        <strong>Couldn&apos;t load the review figures.</strong> {detail} The
        numbers below would be misleading, so none are shown. Reload to retry. If
        this persists, check the review tables directly in Supabase before
        assuming they&apos;re empty.
      </div>
    </div>
  );
}

function InfoState({ children }: { children: React.ReactNode }) {
  return (
    <div className="space-y-8">
      <PageHeader />
      <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-8 text-center shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        {children}
      </div>
    </div>
  );
}

function StatTile({
  label: tileLabel,
  value,
  note,
  valueClassName,
}: {
  label: string;
  value: string;
  note: string;
  valueClassName?: string;
}) {
  return (
    <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
      <p className="text-xs font-medium uppercase tracking-wide text-[var(--brand-gray-admin)]">
        {tileLabel}
      </p>
      <p
        className={[
          "mt-1.5 text-3xl font-semibold tabular-nums text-[var(--brand-navy)]",
          valueClassName ?? "",
        ].join(" ")}
      >
        {value}
      </p>
      <p className="mt-1 text-xs text-[var(--brand-gray-admin)]">{note}</p>
    </div>
  );
}

/** Five stars, `rating` of them filled. Null rating renders a muted dash. */
function Stars({ rating }: { rating: number | null | undefined }) {
  if (typeof rating !== "number" || rating <= 0) {
    return <span className="text-xs text-[var(--brand-gray-admin)]">n/a</span>;
  }
  const filled = Math.max(0, Math.min(5, Math.round(rating)));
  return (
    <span
      className="whitespace-nowrap tracking-[1px] text-sm"
      aria-label={`${filled} out of 5`}
    >
      <span className="text-amber-500">{"★".repeat(filled)}</span>
      <span className="text-[var(--border)]">{"★".repeat(5 - filled)}</span>
    </span>
  );
}

function Panel({
  title,
  note,
  badge,
  children,
}: {
  title: string;
  note: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)] md:p-6">
      <h2 className="flex items-center gap-2.5 text-sm font-semibold text-[var(--brand-navy)]">
        {title}
        {badge}
      </h2>
      <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">{note}</p>
      <div className="mt-5">{children}</div>
    </section>
  );
}

export default async function ReviewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Belt-and-braces: the /admin layout gates the tree, but this page reads via
  // the service role (no RLS backstop), so verify the admin session directly.
  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  // Filters live in the query string (shareable, bookmarkable, refresh-safe).
  const sp = await searchParams;
  const detailContext = reviewContextSearch(sp);
  const spStr = (key: string): string => {
    const v = sp[key];
    return (typeof v === "string" ? v : "").trim();
  };

  const admin = supabaseAdmin();

  const [submissionsRes, reviewsRes] = await Promise.all([
    admin
      .from("review_submissions")
      .select(
        "id, contact_name, reviewing_who, frustration, property_area, is_student, university, overall_title, overall_rating, consent_giveaway, deposit_returned, rent_again, rent_amount, stay_length, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(SUBMISSIONS_FETCH_CAP),
    admin
      .from("reviews")
      .select("submission_id, kind, rating, subject_name, body")
      .order("created_at", { ascending: false })
      .limit(REVIEWS_FETCH_CAP),
  ]);

  // Missing tables → migration 0022 hasn't run. Calm, honest, not an error.
  if (
    isMissingTableError(submissionsRes.error) ||
    isMissingTableError(reviewsRes.error)
  ) {
    return (
      <InfoState>
        <p className="text-sm font-medium text-[var(--brand-navy)]">
          The reviews dashboard is ready, but the data tables aren&apos;t set up
          yet.
        </p>
        <p className="mt-2 text-sm text-[var(--brand-gray-admin)]">
          Once migration 0022 has been run and the first renter shares their
          story, everything will show up here automatically.
        </p>
      </InfoState>
    );
  }

  // Any other failure is real — surface it rather than imply zero reviews.
  if (submissionsRes.error) {
    console.error("admin/reviews submissions read error:", submissionsRes.error);
    return <ErrorState detail="The review submissions read failed." />;
  }
  if (reviewsRes.error) {
    console.error("admin/reviews reviews read error:", reviewsRes.error);
    return <ErrorState detail="The per-dimension reviews read failed." />;
  }

  const submissions = (submissionsRes.data ?? []) as SubmissionRow[];
  const reviews = (reviewsRes.data ?? []) as ReviewRow[];

  const total = submissions.length;

  // Clean read, no rows yet — the ordinary empty state.
  if (total === 0) {
    return (
      <InfoState>
        <p className="text-sm font-medium text-[var(--brand-navy)]">
          No reviews yet.
        </p>
        <p className="mt-2 text-sm text-[var(--brand-gray-admin)]">
          When renters start sharing their stories, the real problem and what to
          build next will take shape right here.
        </p>
      </InfoState>
    );
  }

  // "now" is well-defined and stable for this per-request force-dynamic render;
  // the purity rule guards client re-renders, which can't occur here.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const since7 = new Date(now - 7 * MS_PER_DAY).toISOString();

  // ---- Headline counts -------------------------------------------------
  const thisWeek = submissions.filter((s) => s.created_at >= since7).length;
  const giveawayEntrants = submissions.filter(
    (s) => s.consent_giveaway === true,
  ).length;
  const studentCount = submissions.filter((s) => s.is_student === true).length;
  const studentPct = Math.round((studentCount / total) * 100);
  const avgOverall = average(submissions.map((s) => s.overall_rating));

  // Deposit-return + would-rent-again rates (over renters who answered, not the
  // whole set) — the outcome metrics the lightning round exists to surface.
  const depositAnswered = submissions.filter((s) =>
    ["Yes", "No", "Partly"].includes((s.deposit_returned ?? "").trim()),
  );
  const depositLost = depositAnswered.filter((s) =>
    ["No", "Partly"].includes((s.deposit_returned ?? "").trim()),
  );
  const depositLostPct = depositAnswered.length
    ? Math.round((depositLost.length / depositAnswered.length) * 100)
    : null;
  const againAnswered = submissions.filter((s) =>
    ["Yes", "Maybe", "No"].includes((s.rent_again ?? "").trim()),
  );
  const wouldNotAgain = againAnswered.filter(
    (s) => (s.rent_again ?? "").trim() === "No",
  );
  const wouldNotAgainPct = againAnswered.length
    ? Math.round((wouldNotAgain.length / againAnswered.length) * 100)
    : null;

  // ---- The real problem: frustration breakdown -------------------------
  const frustrationCounts = new Map<string, number>();
  for (const s of submissions) {
    const key = label(s.frustration);
    frustrationCounts.set(key, (frustrationCounts.get(key) ?? 0) + 1);
  }
  const frustrations = [...frustrationCounts.entries()]
    .map(([name, count]) => ({ name, count, pct: (count / total) * 100 }))
    .sort((a, b) => b.count - a.count);
  const topFrustration = frustrations[0] ?? null;
  const maxFrustration = topFrustration?.count ?? 1;

  // ---- Ratings by dimension --------------------------------------------
  // One pass over reviews: per-kind rating list + a per-kind 1..5 histogram.
  const dimRatings: Record<DimensionKind, number[]> = {
    landlord: [],
    agent: [],
    property: [],
    area: [],
  };
  // Also index each submission's dimension ratings for the reviews table.
  const bySubmission = new Map<
    string,
    Partial<Record<DimensionKind, number>>
  >();
  // Concatenated subject names + written bodies per submission, so the "All
  // reviews" search can match on what people actually wrote, not just metadata.
  const textBySubmission = new Map<string, string>();
  for (const r of reviews) {
    const text = `${r.subject_name ?? ""} ${r.body ?? ""}`.trim();
    if (text !== "") {
      const prev = textBySubmission.get(r.submission_id) ?? "";
      textBySubmission.set(r.submission_id, `${prev} ${text}`);
    }
    if (r.kind in dimRatings && typeof r.rating === "number" && r.rating > 0) {
      const kind = r.kind as DimensionKind;
      dimRatings[kind].push(r.rating);
      const entry: Partial<Record<DimensionKind, number>> =
        bySubmission.get(r.submission_id) ?? {};
      entry[kind] = r.rating;
      bySubmission.set(r.submission_id, entry);
    }
  }

  function histogram(values: number[]): number[] {
    const buckets = [0, 0, 0, 0, 0];
    for (const v of values) {
      const i = Math.max(1, Math.min(5, Math.round(v))) - 1;
      buckets[i] += 1;
    }
    return buckets;
  }

  interface DimensionStat {
    kind: string;
    label: string;
    avg: number | null;
    hist: number[];
    n: number;
  }
  const dimensionStats: DimensionStat[] = DIMENSIONS.map((d) => ({
    kind: d.kind,
    label: d.label,
    avg: average(dimRatings[d.kind]),
    hist: histogram(dimRatings[d.kind]),
    n: dimRatings[d.kind].length,
  }));
  const overallHistValues = submissions
    .map((s) => s.overall_rating)
    .filter((v): v is number => typeof v === "number" && v > 0);
  dimensionStats.push({
    kind: "overall",
    label: "Overall",
    avg: avgOverall,
    hist: histogram(overallHistValues),
    n: overallHistValues.length,
  });

  // Lowest-scoring dimension (for the "what to build" callout).
  const scored = dimensionStats.filter((d) => d.avg !== null);
  const lowestDimension =
    scored.length > 0
      ? scored.reduce((lo, d) => (d.avg! < lo.avg! ? d : lo))
      : null;

  // ---- Where it hurts: areas -------------------------------------------
  interface AreaAgg {
    name: string;
    count: number;
    overallSum: number;
    overallN: number;
    frustrations: Map<string, number>;
  }
  const areaMap = new Map<string, AreaAgg>();
  for (const s of submissions) {
    const key = label(s.property_area);
    const entry =
      areaMap.get(key) ??
      ({
        name: key,
        count: 0,
        overallSum: 0,
        overallN: 0,
        frustrations: new Map<string, number>(),
      } satisfies AreaAgg);
    entry.count += 1;
    if (typeof s.overall_rating === "number" && s.overall_rating > 0) {
      entry.overallSum += s.overall_rating;
      entry.overallN += 1;
    }
    const fk = label(s.frustration);
    entry.frustrations.set(fk, (entry.frustrations.get(fk) ?? 0) + 1);
    areaMap.set(key, entry);
  }
  const areas = [...areaMap.values()]
    .map((a) => ({
      name: a.name,
      count: a.count,
      avg: a.overallN > 0 ? a.overallSum / a.overallN : null,
      topComplaint:
        [...a.frustrations.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ??
        NOT_GIVEN,
    }))
    .sort((a, b) => b.count - a.count);
  const topAreas = areas.slice(0, TOP_AREAS);

  // ---- Students: universities ------------------------------------------
  const uniCounts = new Map<string, number>();
  for (const s of submissions) {
    if (s.is_student !== true) continue;
    const name = (s.university ?? "").trim();
    if (name === "") continue;
    uniCounts.set(name, (uniCounts.get(name) ?? 0) + 1);
  }
  const universities = [...uniCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, TOP_UNIS);

  // ---- All reviews: filter + search + sort (query-string driven) -------
  // The panels above summarise the whole dataset; this section lets the founder
  // browse and slice into individual submissions.
  const qRaw = spStr("q");
  const fq = qRaw.toLowerCase();
  const fFrustration = spStr("frustration");
  const fArea = spStr("area");
  const fWho = spStr("who");
  const fRating = spStr("rating"); // "1".."5" = minimum overall rating
  const fStudent = spStr("student"); // "yes" | "no"
  const fGiveaway = spStr("giveaway"); // "yes"
  const fDeposit = spStr("deposit"); // "No" | "Partly" | "Yes"
  const fAgain = spStr("again"); // "No" | "Maybe" | "Yes"
  const fRent = spStr("rent"); // a rent band label
  const fSort = spStr("sort") || "new"; // new | old | high | low
  const filtersActive =
    qRaw !== "" ||
    fFrustration !== "" ||
    fArea !== "" ||
    fWho !== "" ||
    fRating !== "" ||
    fStudent !== "" ||
    fGiveaway !== "" ||
    fDeposit !== "" ||
    fAgain !== "" ||
    fRent !== "";
  const minRating = /^[1-5]$/.test(fRating) ? Number(fRating) : 0;

  // Distinct reviewing_who values, for that filter's dropdown.
  const whoOptions = [
    ...new Set(
      submissions.map((s) => (s.reviewing_who ?? "").trim()).filter(Boolean),
    ),
  ].sort();

  const matches = submissions.filter((s) => {
    if (fFrustration !== "" && label(s.frustration) !== fFrustration)
      return false;
    if (fArea !== "" && label(s.property_area) !== fArea) return false;
    if (fWho !== "" && (s.reviewing_who ?? "").trim() !== fWho) return false;
    if (
      minRating > 0 &&
      !(typeof s.overall_rating === "number" && s.overall_rating >= minRating)
    )
      return false;
    if (fStudent === "yes" && s.is_student !== true) return false;
    if (fStudent === "no" && s.is_student === true) return false;
    if (fGiveaway === "yes" && s.consent_giveaway !== true) return false;
    if (fDeposit !== "" && (s.deposit_returned ?? "").trim() !== fDeposit)
      return false;
    if (fAgain !== "" && (s.rent_again ?? "").trim() !== fAgain) return false;
    if (fRent !== "" && (s.rent_amount ?? "").trim() !== fRent) return false;
    if (fq !== "") {
      const blob = [
        s.contact_name,
        s.overall_title,
        s.property_area,
        s.frustration,
        s.university,
        s.reviewing_who,
        textBySubmission.get(s.id) ?? "",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!blob.includes(fq)) return false;
    }
    return true;
  });

  const sorted = [...matches].sort((a, b) => {
    if (fSort === "old") return a.created_at < b.created_at ? -1 : 1;
    if (fSort === "high") return (b.overall_rating ?? 0) - (a.overall_rating ?? 0);
    if (fSort === "low") return (a.overall_rating ?? 99) - (b.overall_rating ?? 99);
    return a.created_at < b.created_at ? 1 : -1; // newest first (default)
  });
  const shown = sorted.slice(0, LIST_CAP);

  const avgTone = toneOf(avgOverall);

  // Shared styling for the filter inputs/selects (server-rendered GET form).
  const fieldCls =
    "w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] focus:border-[var(--brand-navy)] focus:outline-none";
  const fieldLabelCls =
    "flex flex-col gap-1 text-xs font-medium text-[var(--brand-gray-admin)]";

  return (
    <div className="space-y-8">
      <PageHeader />

      {/* Headline counts */}
      <section className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        <StatTile
          label="Total reviews"
          value={numberFmt.format(total)}
          note="all time"
        />
        <StatTile
          label="New this week"
          value={numberFmt.format(thisWeek)}
          note="in the last 7 days"
        />
        <StatTile
          label="Avg overall"
          value={avgOverall === null ? "n/a" : `${avgOverall.toFixed(1)}★`}
          note="across all reviews"
          valueClassName={TONE_TEXT[avgTone]}
        />
        <StatTile
          label="Deposit not returned"
          value={depositLostPct === null ? "n/a" : `${depositLostPct}%`}
          note="of those who answered"
          valueClassName={
            depositLostPct !== null && depositLostPct >= 40
              ? TONE_TEXT.bad
              : undefined
          }
        />
        <StatTile
          label="Wouldn't rent again"
          value={wouldNotAgainPct === null ? "n/a" : `${wouldNotAgainPct}%`}
          note="of those who answered"
          valueClassName={
            wouldNotAgainPct !== null && wouldNotAgainPct >= 40
              ? TONE_TEXT.bad
              : undefined
          }
        />
        <StatTile
          label="Students"
          value={`${studentPct}%`}
          note="of respondents"
        />
        <StatTile
          label="Giveaway entrants"
          value={numberFmt.format(giveawayEntrants)}
          note="eligible for the draw"
        />
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.35fr_1fr]">
        {/* The real problem */}
        <Panel
          title="The real problem"
          note="The single biggest frustration each renter picked. This is the demand signal for the roadmap."
          badge={
            <span className="rounded-md bg-[var(--brand-navy)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
              what to build
            </span>
          }
        >
          <div className="flex flex-col gap-3">
            {frustrations.map((f, i) => (
              <div
                key={f.name}
                className="grid grid-cols-[minmax(120px,150px)_1fr_44px] items-center gap-3"
              >
                <span className="truncate text-sm text-[var(--brand-ink-admin)]">
                  {f.name}
                </span>
                <span
                  className="h-[22px] overflow-hidden rounded-md bg-[rgba(12,35,72,0.08)]"
                  aria-hidden
                >
                  <span
                    className="block h-full rounded-md"
                    style={{
                      width: `${(f.count / maxFrustration) * 100}%`,
                      backgroundColor:
                        i === 0
                          ? "var(--brand-navy)"
                          : "rgba(12,35,72,0.45)",
                    }}
                  />
                </span>
                <span className="text-right text-sm font-semibold tabular-nums text-[var(--brand-gray-admin)]">
                  {Math.round(f.pct)}%
                </span>
              </div>
            ))}
          </div>
          {topFrustration && lowestDimension && (
            <div className="mt-5 flex items-start gap-3 rounded-[var(--radius-md)] border border-[rgba(45,91,255,0.18)] bg-[rgba(45,91,255,0.06)] p-4">
              <span className="text-xl leading-none" aria-hidden>
                &#128184;
              </span>
              <p className="text-[13px] text-[var(--brand-gray-admin)]">
                <b className="text-[var(--brand-ink-admin)]">
                  {topFrustration.name} is the #1 pain (
                  {Math.round(topFrustration.pct)}%)
                </b>
                , and {lowestDimension.label.toLowerCase()} scores lowest of any
                dimension (
                {lowestDimension.avg === null
                  ? "n/a"
                  : `${lowestDimension.avg.toFixed(1)}★`}
                ). That is the clearest signal for what to build first.
              </p>
            </div>
          )}
        </Panel>

        {/* Ratings by dimension */}
        <Panel
          title="Ratings by dimension"
          note="Average and the 1 to 5 spread. Lower means it hurts more."
        >
          <div className="flex flex-col">
            {dimensionStats.map((d, idx) => {
              const maxBucket = Math.max(1, ...d.hist);
              return (
                <div
                  key={d.kind}
                  className={[
                    "grid grid-cols-[88px_52px_1fr] items-center gap-3 py-2.5",
                    idx < dimensionStats.length - 1
                      ? "border-b border-[var(--border)]"
                      : "",
                  ].join(" ")}
                >
                  <span className="text-[13px] font-semibold text-[var(--brand-ink-admin)]">
                    {d.label}
                  </span>
                  <span
                    className={[
                      "text-lg font-semibold tabular-nums",
                      TONE_TEXT[toneOf(d.avg)],
                    ].join(" ")}
                  >
                    {d.avg === null ? "n/a" : `${d.avg.toFixed(1)}★`}
                  </span>
                  <span>
                    <span
                      className="flex h-8 items-end gap-[3px]"
                      aria-hidden
                    >
                      {d.hist.map((count, b) => (
                        <span
                          key={b}
                          className="relative flex-1 rounded-t-[3px] bg-[rgba(12,35,72,0.08)]"
                        >
                          <span
                            className="absolute inset-x-0 bottom-0 rounded-t-[3px] bg-[var(--brand-navy)]"
                            style={{ height: `${(count / maxBucket) * 100}%` }}
                          />
                        </span>
                      ))}
                    </span>
                    <span className="mt-1 flex gap-[3px]">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <span
                          key={n}
                          className="flex-1 text-center text-[9px] font-semibold text-[var(--brand-gray-admin)]"
                        >
                          {n}
                        </span>
                      ))}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.35fr_1fr]">
        {/* Where it hurts */}
        <Panel
          title="Where it hurts"
          note="Areas by number of reviews and average overall rating. Worst-rated areas flagged."
        >
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]">
                <th className="pb-2 pr-3 font-medium">Area</th>
                <th className="pb-2 pr-3 text-right font-medium">Reviews</th>
                <th className="pb-2 pr-3 text-right font-medium">Avg overall</th>
                <th className="pb-2 font-medium">Top complaint</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {topAreas.map((a) => {
                const tone = toneOf(a.avg);
                return (
                  <tr key={a.name} className="text-[var(--brand-ink-admin)]">
                    <td className="py-2.5 pr-3 font-medium">
                      {a.name === NOT_GIVEN ? (
                        <span className="text-[var(--brand-gray-admin)]">
                          {NOT_GIVEN}
                        </span>
                      ) : (
                        a.name
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {numberFmt.format(a.count)}
                    </td>
                    <td className="py-2.5 pr-3 text-right">
                      <span
                        className={[
                          "inline-block rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                          TONE_PILL[tone],
                        ].join(" ")}
                      >
                        {a.avg === null ? "n/a" : `${a.avg.toFixed(1)}★`}
                      </span>
                    </td>
                    <td className="py-2.5 text-[var(--brand-gray-admin)]">
                      {a.topComplaint}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>

        {/* Students */}
        <Panel
          title="Students"
          note="Student split and where they study."
        >
          <div className="flex items-center gap-5">
            <div
              className="relative h-28 w-28 flex-none rounded-full"
              style={{
                background: `conic-gradient(var(--brand-navy) 0 ${studentPct}%, rgba(12,35,72,0.12) ${studentPct}% 100%)`,
              }}
              aria-hidden
            >
              <div className="absolute inset-[22px] grid place-items-center rounded-full bg-white text-center">
                <div>
                  <span className="block text-2xl font-semibold text-[var(--brand-navy)]">
                    {studentPct}%
                  </span>
                  <span className="text-[11px] text-[var(--brand-gray-admin)]">
                    students
                  </span>
                </div>
              </div>
            </div>
            <div className="text-[13px] text-[var(--brand-gray-admin)]">
              <div className="mb-1.5 flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--brand-navy)]" />
                University students &middot; {studentPct}%
              </div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-[3px] bg-[rgba(12,35,72,0.12)]" />
                Non-students &middot; {100 - studentPct}%
              </div>
            </div>
          </div>
          {universities.length > 0 && (
            <div className="mt-4 border-t border-[var(--border)] pt-3">
              {universities.map((u) => (
                <div
                  key={u.name}
                  className="flex justify-between gap-3 py-1.5 text-[13px] text-[var(--brand-ink-admin)]"
                >
                  <span className="truncate">{u.name}</span>
                  <b className="tabular-nums text-[var(--brand-gray-admin)]">
                    {numberFmt.format(u.count)}
                  </b>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {/* All reviews — browse + filter every submission */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="border-b border-[var(--border)] px-5 py-4 md:px-6">
          <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
            All reviews
          </h2>
          <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">
            Every submission. Filter and search below, then click a title to
            open the full private detail.
          </p>
        </div>

        {/* Filters: a plain GET form so the view is bookmarkable and needs no
            client JS. Selecting values and pressing Filter reloads with the
            query string applied. */}
        <form
          method="get"
          className="grid grid-cols-1 gap-3 border-b border-[var(--border)] px-5 py-4 sm:grid-cols-2 lg:grid-cols-3 md:px-6"
        >
          <label className={`${fieldLabelCls} sm:col-span-2 lg:col-span-3`}>
            Search
            <input
              type="search"
              name="q"
              defaultValue={qRaw}
              placeholder="Name, title, area, university, or any word in a review"
              className={fieldCls}
            />
          </label>

          <label className={fieldLabelCls}>
            Frustration
            <select name="frustration" defaultValue={fFrustration} className={fieldCls}>
              <option value="">All frustrations</option>
              {frustrations.map((f) => (
                <option key={f.name} value={f.name}>
                  {f.name} ({f.count})
                </option>
              ))}
            </select>
          </label>

          <label className={fieldLabelCls}>
            Area
            <select name="area" defaultValue={fArea} className={fieldCls}>
              <option value="">All areas</option>
              {areas.map((a) => (
                <option key={a.name} value={a.name}>
                  {a.name} ({a.count})
                </option>
              ))}
            </select>
          </label>

          <label className={fieldLabelCls}>
            Reviewing
            <select name="who" defaultValue={fWho} className={fieldCls}>
              <option value="">Anyone</option>
              {whoOptions.map((w) => (
                <option key={w} value={w}>
                  {w.charAt(0).toUpperCase() + w.slice(1)}
                </option>
              ))}
            </select>
          </label>

          <label className={fieldLabelCls}>
            Overall rating
            <select name="rating" defaultValue={fRating} className={fieldCls}>
              <option value="">Any rating</option>
              <option value="4">4★ and up</option>
              <option value="3">3★ and up</option>
              <option value="2">2★ and up</option>
            </select>
          </label>

          <label className={fieldLabelCls}>
            Student
            <select name="student" defaultValue={fStudent} className={fieldCls}>
              <option value="">Everyone</option>
              <option value="yes">Students only</option>
              <option value="no">Non-students</option>
            </select>
          </label>

          <label className={fieldLabelCls}>
            Giveaway
            <select name="giveaway" defaultValue={fGiveaway} className={fieldCls}>
              <option value="">All entries</option>
              <option value="yes">Draw entrants only</option>
            </select>
          </label>

          <label className={fieldLabelCls}>
            Deposit returned
            <select name="deposit" defaultValue={fDeposit} className={fieldCls}>
              <option value="">Any</option>
              <option value="Yes">Yes</option>
              <option value="Partly">Partly</option>
              <option value="No">No</option>
              <option value="Not applicable">Not applicable</option>
            </select>
          </label>

          <label className={fieldLabelCls}>
            Would rent again
            <select name="again" defaultValue={fAgain} className={fieldCls}>
              <option value="">Any</option>
              <option value="Yes">Yes</option>
              <option value="Maybe">Maybe</option>
              <option value="No">No</option>
            </select>
          </label>

          <label className={fieldLabelCls}>
            Monthly rent
            <select name="rent" defaultValue={fRent} className={fieldCls}>
              <option value="">Any</option>
              <option value="Under £500">Under £500</option>
              <option value="£500 to £750">£500 to £750</option>
              <option value="£750 to £1,000">£750 to £1,000</option>
              <option value="£1,000 to £1,500">£1,000 to £1,500</option>
              <option value="£1,500+">£1,500+</option>
              <option value="Prefer not to say">Prefer not to say</option>
            </select>
          </label>

          <label className={fieldLabelCls}>
            Sort by
            <select name="sort" defaultValue={fSort} className={fieldCls}>
              <option value="new">Newest first</option>
              <option value="old">Oldest first</option>
              <option value="high">Highest rated</option>
              <option value="low">Lowest rated</option>
            </select>
          </label>

          <div className="flex items-end gap-2">
            <button
              type="submit"
              className="rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
            >
              Filter
            </button>
            {filtersActive && (
              <Link
                href="/admin/reviews"
                className="rounded-[var(--radius-md)] border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--brand-gray-admin)] hover:text-[var(--brand-navy)]"
              >
                Clear
              </Link>
            )}
          </div>
        </form>

        <div className="border-b border-[var(--border)] px-5 py-3 text-xs text-[var(--brand-gray-admin)] md:px-6">
          {matches.length === 0 ? (
            <>No reviews match these filters.</>
          ) : (
            <>
              Showing <b className="text-[var(--brand-ink-admin)]">{numberFmt.format(shown.length)}</b>
              {shown.length < matches.length && (
                <> of {numberFmt.format(matches.length)}</>
              )}{" "}
              {matches.length === 1 ? "review" : "reviews"}
              {filtersActive
                ? ` matching your filters (of ${numberFmt.format(total)} total)`
                : ""}
              {shown.length < matches.length && (
                <>. Narrow the filters to see the rest.</>
              )}
            </>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]">
                <th className="px-5 py-3 font-medium md:px-6">Title</th>
                <th className="px-5 py-3 font-medium">From</th>
                <th className="px-5 py-3 font-medium">Area</th>
                <th className="px-5 py-3 font-medium">Overall</th>
                <th className="px-5 py-3 font-medium">Landlord</th>
                <th className="px-5 py-3 font-medium">Property</th>
                <th className="px-5 py-3 font-medium">Area</th>
                <th className="px-5 py-3 font-medium">Top frustration</th>
                <th className="px-5 py-3 font-medium">Student</th>
                <th className="px-5 py-3 pr-5 font-medium md:pr-6">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {shown.length === 0 && (
                <tr>
                  <td
                    colSpan={10}
                    className="px-5 py-10 text-center text-sm text-[var(--brand-gray-admin)] md:px-6"
                  >
                    No reviews match these filters.{" "}
                    <Link
                      href="/admin/reviews"
                      className="text-[var(--brand-navy)] underline"
                    >
                      Clear filters
                    </Link>
                  </td>
                </tr>
              )}
              {shown.map((s) => {
                const dims: Partial<Record<DimensionKind, number>> =
                  bySubmission.get(s.id) ?? {};
                const title = (s.overall_title ?? "").trim();
                const uni = (s.university ?? "").trim();
                const name = (s.contact_name ?? "").trim();
                return (
                  <tr key={s.id} className="text-[var(--brand-ink-admin)]">
                    <td className="px-5 py-3 md:px-6">
                      <Link
                        href={`/admin/reviews/${s.id}${detailContext ? `?${detailContext}` : ""}`}
                        className="font-medium text-[var(--brand-navy)] hover:underline"
                      >
                        {title === "" ? "(untitled)" : title}
                      </Link>
                    </td>
                    <td className="px-5 py-3">
                      {name === "" ? (
                        <span className="text-[var(--brand-gray-admin)]">
                          {NOT_GIVEN}
                        </span>
                      ) : (
                        name
                      )}
                    </td>
                    <td className="px-5 py-3">
                      {label(s.property_area) === NOT_GIVEN ? (
                        <span className="text-[var(--brand-gray-admin)]">
                          {NOT_GIVEN}
                        </span>
                      ) : (
                        label(s.property_area)
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <Stars rating={s.overall_rating} />
                    </td>
                    <td className="px-5 py-3">
                      <Stars rating={dims.landlord} />
                    </td>
                    <td className="px-5 py-3">
                      <Stars rating={dims.property} />
                    </td>
                    <td className="px-5 py-3">
                      <Stars rating={dims.area} />
                    </td>
                    <td className="px-5 py-3">
                      <span className="inline-block whitespace-nowrap rounded-md bg-[rgba(45,91,255,0.07)] px-2 py-1 text-[11px] font-semibold text-[var(--brand-navy)]">
                        {label(s.frustration)}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-xs font-medium text-[var(--brand-gray-admin)]">
                      {s.is_student === true ? (
                        <span
                          className="block max-w-[140px] truncate"
                          title={uni || "Student"}
                        >
                          {uni || "Student"}
                        </span>
                      ) : (
                        "No"
                      )}
                    </td>
                    <td className="px-5 py-3 pr-5 whitespace-nowrap text-xs text-[var(--brand-gray-admin)] md:pr-6">
                      {dateShort.format(new Date(s.created_at))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t border-[var(--border)] px-5 py-4 text-xs leading-relaxed text-[var(--brand-gray-admin)] md:px-6">
          Click any title to open the full submission: who wrote it (name,
          email, address) and every word of each review. These private details
          are for you only and are never shown publicly; reviews publish
          anonymously.
        </p>
      </section>
    </div>
  );
}
