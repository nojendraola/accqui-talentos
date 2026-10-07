// Interview Intelligence — Server Component.
//
// Read-only analytics across interviews, scorecards, and candidate scores.
// The /admin layout has already verified the caller is admin/super_admin;
// supabaseServer() carries that session and the RLS admin policies allow
// reading everything needed here.
//
// All aggregation is done in JS (not SQL) — data volumes are small and it is
// easier to reason about and keep type-safe.
import Link from "next/link";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { ReadUnavailable } from "@/components/admin/ReadUnavailable";

export const metadata: Metadata = { title: "Interview intelligence" };

// Prevent caching — this reads the caller's session cookie.
export const dynamic = "force-dynamic";

const numberFmt = new Intl.NumberFormat("en-GB");

// Score dimension keys on interview_scorecards, plus human labels.
const SCORECARD_DIMENSIONS: { key: string; label: string }[] = [
  { key: "communication_score", label: "Communication" },
  { key: "ownership_score", label: "Ownership" },
  { key: "role_fit_score", label: "Role fit" },
  { key: "problem_solving_score", label: "Problem solving" },
  { key: "mission_fit_score", label: "Mission fit" },
  { key: "reliability_score", label: "Reliability" },
  { key: "overall_score", label: "Overall" },
];

// Human-readable labels for the interview_outcome enum.
const OUTCOME_LABELS: Record<string, string> = {
  pending: "Pending",
  passed: "Passed",
  failed: "Did not pass",
  no_show: "No-show",
  rescheduled: "Rescheduled",
  cancelled: "Cancelled",
};

// The order we want outcomes displayed in.
const OUTCOME_ORDER = [
  "passed",
  "pending",
  "failed",
  "no_show",
  "rescheduled",
  "cancelled",
];

// Accent colours per outcome — used on the bar fill.
const OUTCOME_COLOUR: Record<string, string> = {
  passed: "var(--brand-navy)",
  pending: "var(--brand-gold)",
  failed: "#9CA3AF",
  no_show: "#EF4444",
  rescheduled: "#60A5FA",
  cancelled: "#D1D5DB",
};

// Maximum re-engage candidates to surface.
const RE_ENGAGE_CAP = 25;

// ----------------------------------------------------------------------------
// Presentational primitives — no interactivity, server-safe.
// ----------------------------------------------------------------------------

/** A page-level section card with a heading. */
function Card({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
      <div className="mb-5">
        <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
          {title}
        </h2>
        {hint ? (
          <p className="mt-1 text-xs text-[var(--brand-gray-admin)]">{hint}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** One big headline stat. */
function StatCard({
  label,
  value,
  caption,
}: {
  label: string;
  value: string;
  caption?: string;
}) {
  return (
    <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
      <p className="text-xs font-medium text-[var(--brand-gray-admin)]">
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold leading-tight tracking-tight text-[var(--brand-navy)]">
        {value}
      </p>
      {caption ? (
        <p className="mt-1 text-xs text-[var(--brand-gray-admin)]">{caption}</p>
      ) : null}
    </div>
  );
}

/** A CSS-only horizontal bar — no chart library. */
function Bar({
  label,
  value,
  max,
  colour = "var(--brand-gold)",
  badge,
}: {
  label: string;
  value: number;
  max: number;
  colour?: string;
  badge?: string;
}) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <li>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="truncate text-[var(--brand-ink-admin)]">{label}</span>
        <span className="shrink-0 tabular-nums text-[var(--brand-gray-admin)]">
          {badge ?? numberFmt.format(value)}
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-[var(--brand-navy)]/5"
        role="presentation"
      >
        <div
          className="h-full rounded-full"
          style={{
            width: `${Math.max(pct, value > 0 ? 4 : 0)}%`,
            backgroundColor: colour,
          }}
        />
      </div>
    </li>
  );
}

/** Calm empty state — never a crash or a blank screen. */
function Empty({ message }: { message: string }) {
  return (
    <p className="text-sm text-[var(--brand-gray-admin)] italic">{message}</p>
  );
}

// ----------------------------------------------------------------------------
// Page
// ----------------------------------------------------------------------------

export default async function InterviewIntelligencePage() {
  const supabase = await supabaseServer();

  // Fetch all the data we need in parallel.
  // We select only the columns we actually use — not SELECT *.
  const [interviewsRes, scorecardsRes, candidateScoresRes, applicantsRes] =
    await Promise.all([
      // All interviews with the columns needed for sections 1–2 + 4.
      supabase
        .from("interviews")
        .select(
          "id, applicant_id, outcome, ai_summary, ai_interview_score, feedback_sent",
        ),

      // All scorecards — for section 3 dimension averages.
      supabase.from("interview_scorecards").select(
        [
          "communication_score",
          "ownership_score",
          "role_fit_score",
          "problem_solving_score",
          "mission_fit_score",
          "reliability_score",
          "overall_score",
        ].join(", "),
      ),

      // Application scores for the comparison table (section 2).
      supabase
        .from("candidate_scores")
        .select("applicant_id, total_score"),

      // Applicants for names, status, and role_interests (sections 2 + 4).
      supabase
        .from("applicants")
        .select("id, full_name, status, role_interests"),
    ]);

  const interviews = interviewsRes.data ?? [];
  const scorecards = scorecardsRes.data ?? [];
  const candidateScores = candidateScoresRes.data ?? [];
  const applicants = applicantsRes.data ?? [];
  const comparisonFailed = Boolean(interviewsRes.error || candidateScoresRes.error || applicantsRes.error);

  // Build fast lookup maps so JS stitching is O(1) per row.
  const applicantById = new Map(applicants.map((a) => [a.id, a]));
  const candidateScoreByApplicant = new Map(
    candidateScores
      .filter(
        (s): s is typeof s & { total_score: number } =>
          typeof s.total_score === "number",
      )
      .map((s) => [s.applicant_id, s.total_score]),
  );

  // ─── Section 1: Overview counts ─────────────────────────────────────────

  const totalInterviews = interviews.length;

  // Count by outcome — keyed by the enum value.
  const outcomeCounts = new Map<string, number>();
  for (const iv of interviews) {
    const k = iv.outcome ?? "pending";
    outcomeCounts.set(k, (outcomeCounts.get(k) ?? 0) + 1);
  }

  const withAiSummary = interviews.filter(
    (iv) => iv.ai_summary != null,
  ).length;

  const feedbackSent = interviews.filter((iv) => iv.feedback_sent === true).length;

  // ─── Section 2: Application score vs interview score ─────────────────────

  // Only rows where BOTH scores exist.
  type ComparisonRow = {
    applicantId: string;
    name: string;
    appScore: number;
    interviewScore: number;
    delta: number;
  };

  const comparisonRows: ComparisonRow[] = [];

  for (const iv of interviews) {
    const interviewScore = iv.ai_interview_score;
    if (typeof interviewScore !== "number") continue;

    const appScore = candidateScoreByApplicant.get(iv.applicant_id);
    if (typeof appScore !== "number") continue;

    const applicant = applicantById.get(iv.applicant_id);
    const name = applicant?.full_name?.trim() || "Unknown candidate";

    comparisonRows.push({
      applicantId: iv.applicant_id,
      name,
      appScore,
      interviewScore,
      delta: interviewScore - appScore,
    });
  }

  // Sort by interview score descending so strongest performers appear first.
  comparisonRows.sort((a, b) => b.interviewScore - a.interviewScore);

  // ─── Section 3: Scorecard dimension averages ─────────────────────────────

  type DimensionAverages = Record<string, number | null>;

  const dimensionAverages: DimensionAverages = {};

  for (const { key } of SCORECARD_DIMENSIONS) {
    const values = scorecards
      .map((sc) => {
        // The scorecard object from supabase-js is typed as a plain object;
        // we cast via `unknown` rather than `any` for stricter safety.
        const v = (sc as unknown as Record<string, number | null>)[key];
        return typeof v === "number" ? v : null;
      })
      .filter((v): v is number => v !== null);

    dimensionAverages[key] =
      values.length > 0
        ? values.reduce((sum, v) => sum + v, 0) / values.length
        : null;
  }

  const maxDimensionAvg = Math.max(
    100, // bars are always relative to 100 (scores are out of 100)
    ...Object.values(dimensionAverages).filter((v): v is number => v !== null),
  );

  // ─── Section 4: Talent pool to re-engage ─────────────────────────────────

  // Rejected applicants with a strong application OR interview score (≥ 70).
  // We cap at RE_ENGAGE_CAP and note when we do.
  type ReEngageRow = {
    applicantId: string;
    name: string;
    roleInterests: string[];
    bestScore: number;
    scoreLabel: string;
  };

  const reEngageCandidates: ReEngageRow[] = [];

  const rejectedApplicants = applicants.filter((a) => a.status === "rejected");

  for (const applicant of rejectedApplicants) {
    const appScore = candidateScoreByApplicant.get(applicant.id) ?? null;

    // Find the highest ai_interview_score for this applicant across all
    // their interviews (there may be more than one).
    const interviewScores = interviews
      .filter((iv) => iv.applicant_id === applicant.id)
      .map((iv) => iv.ai_interview_score)
      .filter((s): s is number => typeof s === "number");

    const bestInterviewScore =
      interviewScores.length > 0 ? Math.max(...interviewScores) : null;

    const qualifiesOnApp = appScore !== null && appScore >= 70;
    const qualifiesOnInterview =
      bestInterviewScore !== null && bestInterviewScore >= 70;

    if (!qualifiesOnApp && !qualifiesOnInterview) continue;

    // Present whichever score is higher.
    let bestScore: number;
    let scoreLabel: string;

    if (
      bestInterviewScore !== null &&
      (appScore === null || bestInterviewScore >= appScore)
    ) {
      bestScore = bestInterviewScore;
      scoreLabel = "interview score";
    } else {
      bestScore = appScore!;
      scoreLabel = "application score";
    }

    reEngageCandidates.push({
      applicantId: applicant.id,
      name: applicant.full_name?.trim() || "Unknown candidate",
      roleInterests: applicant.role_interests ?? [],
      bestScore,
      scoreLabel,
    });
  }

  // Sort by best score descending.
  reEngageCandidates.sort((a, b) => b.bestScore - a.bestScore);

  const capped = reEngageCandidates.length > RE_ENGAGE_CAP;
  const reEngageList = reEngageCandidates.slice(0, RE_ENGAGE_CAP);

  // ─── Render ──────────────────────────────────────────────────────────────

  return (
    <div className="space-y-10">
      {/* Back to parent (audit fix — Phase 2). Matches the pattern used on
          /admin/applications/[id]:186-191 for visual consistency. */}
      <Link
        href="/admin/interviews"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--brand-gray-admin)] transition-colors hover:text-[var(--brand-navy)]"
      >
        <span aria-hidden>←</span> Interviews
      </Link>

      {/* Page header */}
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
          Interview analytics
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Interview intelligence
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {interviewsRes.error ? "Interview data is unavailable. Reload to retry." : totalInterviews === 0
            ? "No interviews on record yet."
            : `${numberFmt.format(totalInterviews)} ${
                totalInterviews === 1 ? "interview" : "interviews"
              } on record. Scores and signals across every stage of the process.`}
        </p>
      </header>

      {/* ── Section 1: Overview counts ──────────────────────────────────── */}
      {interviewsRes.error ? <ReadUnavailable subject="the interview overview" /> : <section>
        <h2 className="mb-4 text-sm font-semibold text-[var(--brand-navy)]">
          Overview
        </h2>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard
            label="Total interviews"
            value={numberFmt.format(totalInterviews)}
            caption={
              totalInterviews === 0
                ? "None yet"
                : `across all stages and outcomes`
            }
          />
          <StatCard
            label="AI summary generated"
            value={numberFmt.format(withAiSummary)}
            caption={
              totalInterviews > 0
                ? `${Math.round((withAiSummary / totalInterviews) * 100)}% of interviews`
                : "—"
            }
          />
          <StatCard
            label="Feedback reports sent"
            value={numberFmt.format(feedbackSent)}
            caption={
              totalInterviews > 0
                ? `${Math.round((feedbackSent / totalInterviews) * 100)}% sent`
                : "—"
            }
          />
          <StatCard
            label="Comparison data available"
            value={comparisonFailed ? "Unavailable" : numberFmt.format(comparisonRows.length)}
            caption="candidates with both scores"
          />
        </div>

        {/* Outcome breakdown */}
        <div className="mt-4">
          <Card
            title="Outcome breakdown"
            hint="All interviews grouped by their recorded outcome."
          >
            {totalInterviews === 0 ? (
              <Empty message="No interview outcomes to show yet." />
            ) : (
              <ul className="space-y-3">
                {OUTCOME_ORDER.filter((o) => (outcomeCounts.get(o) ?? 0) > 0).map(
                  (outcome) => {
                    const count = outcomeCounts.get(outcome) ?? 0;
                    return (
                      <Bar
                        key={outcome}
                        label={OUTCOME_LABELS[outcome] ?? outcome}
                        value={count}
                        max={totalInterviews}
                        colour={OUTCOME_COLOUR[outcome] ?? "var(--brand-gold)"}
                      />
                    );
                  },
                )}
                {/* Tidy up any outcomes not in our ordered list */}
                {[...outcomeCounts.entries()]
                  .filter(([o]) => !OUTCOME_ORDER.includes(o))
                  .map(([outcome, count]) => (
                    <Bar
                      key={outcome}
                      label={OUTCOME_LABELS[outcome] ?? outcome}
                      value={count}
                      max={totalInterviews}
                    />
                  ))}
              </ul>
            )}
          </Card>
        </div>
      </section>}

      {/* ── Section 2: Application vs interview score comparison ─────────── */}
      <Card
        title="Application score vs interview score"
        hint="Candidates who have both an AI application score and an AI interview score. Delta = interview score minus application score."
      >
        {comparisonFailed ? <ReadUnavailable subject="score comparisons" /> : comparisonRows.length === 0 ? (
          <Empty message="No candidates have both an application score and an interview score yet. Scores appear here once AI review and interview analysis have both run." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border)]">
                  <th className="pb-2 text-left font-medium text-[var(--brand-gray-admin)]">
                    Candidate
                  </th>
                  <th className="pb-2 text-right font-medium text-[var(--brand-gray-admin)]">
                    Application
                  </th>
                  <th className="pb-2 text-right font-medium text-[var(--brand-gray-admin)]">
                    Interview
                  </th>
                  <th className="pb-2 text-right font-medium text-[var(--brand-gray-admin)]">
                    Delta
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {comparisonRows.map((row) => (
                  <tr
                    key={row.applicantId}
                    className="transition-colors hover:bg-[var(--brand-cream-admin)]/60"
                  >
                    <td className="py-3">
                      <Link
                        href={`/admin/applications/${row.applicantId}`}
                        className="font-medium text-[var(--brand-navy)] underline-offset-2 hover:underline"
                      >
                        {row.name}
                      </Link>
                    </td>
                    <td className="py-3 text-right tabular-nums text-[var(--brand-ink-admin)]">
                      {row.appScore.toFixed(1)}
                    </td>
                    <td className="py-3 text-right tabular-nums text-[var(--brand-ink-admin)]">
                      {row.interviewScore.toFixed(1)}
                    </td>
                    <td className="py-3 text-right tabular-nums">
                      <span
                        className={[
                          "rounded-full px-2 py-0.5 text-xs font-semibold",
                          row.delta > 0
                            ? "bg-green-50 text-green-700"
                            : row.delta < 0
                              ? "bg-red-50 text-red-600"
                              : "bg-[var(--brand-navy)]/5 text-[var(--brand-gray-admin)]",
                        ].join(" ")}
                      >
                        {row.delta > 0 ? "+" : ""}
                        {row.delta.toFixed(1)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ── Section 3: Scorecard dimension averages ──────────────────────── */}
      <Card
        title="Scorecard dimension averages"
        hint={
          scorecardsRes.error ? "Scorecard data is unavailable." : scorecards.length > 0
            ? `Averaged across ${numberFmt.format(scorecards.length)} ${scorecards.length === 1 ? "scorecard" : "scorecards"}. Scores are out of 100.`
            : "Averages appear here once interviewers have submitted scorecards."
        }
      >
        {scorecardsRes.error ? <ReadUnavailable subject="scorecard averages" /> : scorecards.length === 0 ? (
          <Empty message="No scorecards have been submitted yet." />
        ) : (
          <ul className="space-y-4">
            {SCORECARD_DIMENSIONS.map(({ key, label }) => {
              const avg = dimensionAverages[key];
              return (
                <Bar
                  key={key}
                  label={label}
                  value={avg ?? 0}
                  max={maxDimensionAvg}
                  colour={
                    key === "overall_score"
                      ? "var(--brand-navy)"
                      : "var(--brand-gold)"
                  }
                  badge={avg !== null ? `${avg.toFixed(1)} / 100` : "—"}
                />
              );
            })}
          </ul>
        )}
      </Card>

      {/* ── Section 4: Talent pool to re-engage ─────────────────────────── */}
      <Card
        title="Talent pool to re-engage"
        hint="Candidates marked as rejected who nonetheless achieved a strong score (≥ 70 on application or interview). Worth keeping in mind for future roles."
      >
        {comparisonFailed ? <ReadUnavailable subject="the talent pool" /> : reEngageList.length === 0 ? (
          <Empty message="No rejected candidates with a score of 70 or above. This list will populate as the pipeline grows." />
        ) : (
          <>
            {capped ? (
              <p className="mb-4 text-xs text-[var(--brand-gray-admin)]">
                Showing the top {RE_ENGAGE_CAP} by score.{" "}
                {numberFmt.format(reEngageCandidates.length)} candidates qualify
                in total.
              </p>
            ) : null}

            <ul className="divide-y divide-[var(--border)]">
              {reEngageList.map((row) => (
                <li key={row.applicantId}>
                  <Link
                    href={`/admin/applications/${row.applicantId}`}
                    className="flex items-center gap-4 py-3 transition-colors hover:bg-[var(--brand-cream-admin)]/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[var(--brand-ink-admin)]">
                        {row.name}
                      </p>
                      {row.roleInterests.length > 0 ? (
                        <p className="mt-0.5 truncate text-xs text-[var(--brand-gray-admin)]">
                          {row.roleInterests.join(", ")}
                        </p>
                      ) : null}
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="rounded-full bg-[var(--brand-gold)]/15 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[var(--brand-navy)]">
                        {row.bestScore.toFixed(0)}
                      </span>
                      <p className="mt-0.5 text-[10px] text-[var(--brand-gray-admin)]">
                        {row.scoreLabel}
                      </p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}
