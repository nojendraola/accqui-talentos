// Founder Command Centre — Server Component.
// The single screen a founder opens to read the business: the applicant
// funnel, what renters are actually struggling with, which roles and
// universities are pulling weight, the quality of the talent pool, and the
// state of the community. Every headline number is framed as the founder
// question it answers.
//
// Reads via supabaseServer() so the RLS admin-read policies (is_admin()) are
// the guard — the /admin layout has already verified the caller is an admin.
// Data volumes are small, so we fetch rows and aggregate in JS wherever SQL
// grouping isn't trivial (role_interests is a text[], categories want labels,
// etc.). No chart library — bars are plain CSS.
import Link from "next/link";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/constants/roles";
import {
  APPLICATION_STATUSES,
  STATUS_LABELS,
  STATUS_BADGE,
  type ApplicationStatus,
} from "@/lib/admin/status";
import { RESEARCH_CATEGORY_LABELS } from "@/lib/admin/research-categories";
import { BETA_LEVEL_LABELS } from "@/lib/admin/community";

export const metadata: Metadata = { title: "Intelligence" };

const numberFmt = new Intl.NumberFormat("en-GB");

// ----------------------------------------------------------------------------
// Small presentational primitives (server-safe — no interactivity).
// ----------------------------------------------------------------------------

/** A framed section: the founder question as the heading, optional sub-line. */
function Section({
  question,
  hint,
  children,
}: {
  question: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
      <div className="mb-5">
        <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
          {question}
        </h2>
        {hint ? (
          <p className="mt-1 text-xs text-[var(--brand-gray-admin)]">{hint}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** A headline answer card — one big number that answers a founder question. */
function AnswerCard({
  question,
  value,
  caption,
}: {
  question: string;
  value: string;
  caption?: string;
}) {
  return (
    <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
      <p className="text-xs font-medium text-[var(--brand-gray-admin)]">
        {question}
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

/** A single horizontal bar in a CSS-only bar list. */
function Bar({
  label,
  count,
  max,
  emphasise = false,
}: {
  label: string;
  count: number;
  max: number;
  emphasise?: boolean;
}) {
  const pct = max > 0 ? Math.round((count / max) * 100) : 0;
  return (
    <li>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="truncate text-[var(--brand-ink-admin)]">{label}</span>
        <span className="shrink-0 tabular-nums text-[var(--brand-gray-admin)]">
          {numberFmt.format(count)}
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-[var(--brand-navy)]/5"
        role="presentation"
      >
        <div
          className={[
            "h-full rounded-full",
            emphasise
              ? "bg-[var(--brand-navy)]"
              : "bg-[var(--brand-gold)]",
          ].join(" ")}
          style={{ width: `${Math.max(pct, count > 0 ? 4 : 0)}%` }}
        />
      </div>
    </li>
  );
}

/** Empty-state line for a section with no data yet. */
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-[var(--brand-gray-admin)]">{children}</p>;
}

// ----------------------------------------------------------------------------
// Aggregation helpers (pure — easy to read at a glance).
// ----------------------------------------------------------------------------

function tally(values: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const v of values) {
    if (!v) continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return counts;
}

function topEntries(counts: Map<string, number>, limit?: number) {
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return typeof limit === "number" ? sorted.slice(0, limit) : sorted;
}

export default async function IntelligencePage() {
  const supabase = await supabaseServer();

  // Pull the raw rows we need. Small data — a handful of full-column-light
  // selects is cheaper to reason about than bespoke SQL grouping.
  const [
    applicantsRes,
    researchRes,
    scoresRes,
    betaRes,
    contributorsRes,
    ambassadorsRes,
    featureRequestsRes,
  ] = await Promise.all([
    // Real applications only (draft=false), the fields we aggregate on.
    supabase
      .from("applicants")
      .select("status, role_interests, university")
      .eq("draft", false),
    supabase.from("research_responses").select("category"),
    supabase
      .from("candidate_scores")
      .select("applicant_id, total_score, recommended_role, summary"),
    supabase.from("beta_testers").select("level"),
    supabase.from("contributors").select("active"),
    supabase.from("ambassadors").select("active"),
    supabase
      .from("feature_requests")
      .select("id, title, votes, status")
      .order("votes", { ascending: false }),
  ]);

  const applicants = applicantsRes.data ?? [];
  const research = researchRes.data ?? [];
  const scores = scoresRes.data ?? [];
  const betaTesters = betaRes.data ?? [];
  const contributors = contributorsRes.data ?? [];
  const ambassadors = ambassadorsRes.data ?? [];
  const featureRequests = featureRequestsRes.data ?? [];

  // --- Applicant funnel: counts per status, in pipeline order. ---
  const statusCounts = tally(applicants.map((a) => a.status));
  const totalApplications = applicants.length;
  const funnel = APPLICATION_STATUSES.map((status) => ({
    status,
    count: statusCounts.get(status) ?? 0,
  }));
  const funnelMax = Math.max(1, ...funnel.map((f) => f.count));
  const acceptedCount = statusCounts.get("accepted") ?? 0;

  // --- Top renter problems: research_responses grouped by category. ---
  const problemCounts = tally(research.map((r) => r.category));
  const problems = topEntries(problemCounts);
  const problemsMax = problems.length > 0 ? problems[0][1] : 1;
  const totalResearch = research.length;
  const topProblem = problems[0];

  // --- Role demand: unnest role_interests text[] across all applicants. ---
  const roleCounts = tally(applicants.flatMap((a) => a.role_interests ?? []));
  const roles = topEntries(roleCounts, 8);
  const rolesMax = roles.length > 0 ? roles[0][1] : 1;
  const topRole = roles[0];

  // --- University breakdown: top 10, ignoring null/blank. ---
  const uniCounts = tally(
    applicants
      .map((a) => a.university?.trim())
      .filter((u): u is string => Boolean(u)),
  );
  const universities = topEntries(uniCounts, 10);
  const universitiesMax = universities.length > 0 ? universities[0][1] : 1;
  const distinctUniversities = uniCounts.size;

  // --- Talent quality: candidate_scores. ---
  const reviewedScores = scores.filter(
    (s): s is typeof s & { total_score: number } =>
      typeof s.total_score === "number",
  );
  const reviewedCount = reviewedScores.length;
  const avgScore =
    reviewedCount > 0
      ? reviewedScores.reduce((sum, s) => sum + s.total_score, 0) /
        reviewedCount
      : null;
  const topCandidates = [...reviewedScores]
    .sort((a, b) => b.total_score - a.total_score)
    .slice(0, 5);

  // --- Community snapshot. ---
  const betaByLevel = tally(betaTesters.map((b) => b.level));
  const activeContributors = contributors.filter((c) => c.active).length;
  const activeAmbassadors = ambassadors.filter((a) => a.active).length;
  const topFeatureRequests = featureRequests.slice(0, 5);
  const totalFeatureVotes = featureRequests.reduce(
    (sum, f) => sum + (f.votes ?? 0),
    0,
  );

  return (
    <div className="space-y-10">
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
          Founder Command Centre
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Intelligence
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          The whole business on one screen — pipeline, renter signal, talent and
          community. Every number answers a question.
        </p>
      </header>

      {/* Headline answers — the questions a founder asks first. */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <AnswerCard
          question="How many real applications?"
          value={numberFmt.format(totalApplications)}
          caption={`${numberFmt.format(acceptedCount)} accepted so far`}
        />
        <AnswerCard
          question="What's the biggest renter problem?"
          value={topProblem ? RESEARCH_CATEGORY_LABELS[topProblem[0]] : "—"}
          caption={
            topProblem
              ? `${numberFmt.format(topProblem[1])} of ${numberFmt.format(
                  totalResearch,
                )} responses`
              : "No research responses yet"
          }
        />
        <AnswerCard
          question="Which role is most wanted?"
          value={topRole ? (ROLE_LABELS[topRole[0]] ?? topRole[0]) : "—"}
          caption={
            topRole
              ? `${numberFmt.format(topRole[1])} interested applicant${
                  topRole[1] === 1 ? "" : "s"
                }`
              : "No role interest recorded yet"
          }
        />
        <AnswerCard
          question="How strong is the talent pool?"
          value={avgScore !== null ? avgScore.toFixed(1) : "—"}
          caption={
            reviewedCount > 0
              ? `avg score · ${numberFmt.format(reviewedCount)} reviewed`
              : "No candidates scored yet"
          }
        />
      </section>

      {/* Applicant funnel + renter problems side by side on wide screens. */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          question="Where does the pipeline stand?"
          hint="Applicants by stage, new through to accepted."
        >
          {totalApplications === 0 ? (
            <Empty>No applications submitted yet.</Empty>
          ) : (
            <ul className="space-y-3">
              {funnel.map(({ status, count }) => (
                <FunnelBar
                  key={status}
                  status={status}
                  count={count}
                  max={funnelMax}
                />
              ))}
            </ul>
          )}
        </Section>

        <Section
          question="What are renters actually struggling with?"
          hint="Research responses grouped by problem area — the core renter intelligence."
        >
          {problems.length === 0 ? (
            <Empty>No research responses yet.</Empty>
          ) : (
            <ul className="space-y-3">
              {problems.map(([category, count], i) => (
                <Bar
                  key={category}
                  label={RESEARCH_CATEGORY_LABELS[category] ?? category}
                  count={count}
                  max={problemsMax}
                  emphasise={i === 0}
                />
              ))}
            </ul>
          )}
        </Section>
      </div>

      {/* Role demand + universities. */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          question="Which roles is the talent pull strongest for?"
          hint="Tally of every role interest across all applications (each applicant may pick up to three)."
        >
          {roles.length === 0 ? (
            <Empty>No role interests recorded yet.</Empty>
          ) : (
            <ul className="space-y-3">
              {roles.map(([roleId, count], i) => (
                <Bar
                  key={roleId}
                  label={ROLE_LABELS[roleId] ?? roleId}
                  count={count}
                  max={rolesMax}
                  emphasise={i === 0}
                />
              ))}
            </ul>
          )}
        </Section>

        <Section
          question="Which universities are we reaching?"
          hint={
            distinctUniversities > 0
              ? `${numberFmt.format(distinctUniversities)} universities represented — top 10 shown.`
              : "Top 10 by applicant count."
          }
        >
          {universities.length === 0 ? (
            <Empty>No universities recorded yet.</Empty>
          ) : (
            <ul className="space-y-3">
              {universities.map(([uni, count], i) => (
                <Bar
                  key={uni}
                  label={uni}
                  count={count}
                  max={universitiesMax}
                  emphasise={i === 0}
                />
              ))}
            </ul>
          )}
        </Section>
      </div>

      {/* Talent quality — the strongest candidates, linked to their profile. */}
      <Section
        question="Who are the strongest candidates right now?"
        hint={
          reviewedCount > 0
            ? `${numberFmt.format(reviewedCount)} reviewed · average score ${
                avgScore !== null ? avgScore.toFixed(1) : "—"
              }. Top five by total score.`
            : "AI review output appears here once candidates are scored."
        }
      >
        {topCandidates.length === 0 ? (
          <Empty>No candidates have been scored yet.</Empty>
        ) : (
          <ol className="divide-y divide-[var(--border)]">
            {topCandidates.map((candidate, i) => (
              <li key={candidate.applicant_id}>
                <Link
                  href={`/admin/applications/${candidate.applicant_id}`}
                  className="flex items-center gap-4 py-3 transition-colors hover:bg-[var(--brand-cream-admin)]/60"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--brand-navy)]/5 text-xs font-semibold tabular-nums text-[var(--brand-navy)]">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[var(--brand-ink-admin)]">
                      {candidate.recommended_role
                        ? (ROLE_LABELS[candidate.recommended_role] ??
                          candidate.recommended_role)
                        : "Candidate"}
                    </p>
                    {candidate.summary ? (
                      <p className="truncate text-xs text-[var(--brand-gray-admin)]">
                        {candidate.summary}
                      </p>
                    ) : null}
                  </div>
                  <span className="shrink-0 rounded-full bg-[var(--brand-gold)]/15 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[var(--brand-navy)]">
                    {candidate.total_score.toFixed(1)}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </Section>

      {/* Community / contributor snapshot. */}
      <div className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
            How healthy is the community?
          </h2>
          <p className="mt-1 text-xs text-[var(--brand-gray-admin)]">
            The people building alongside us — testers, contributors and
            ambassadors.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <AnswerCard
            question="Beta testers"
            value={numberFmt.format(betaTesters.length)}
            caption={
              betaByLevel.size > 0
                ? topEntries(betaByLevel)
                    .map(
                      ([level, n]) =>
                        `${numberFmt.format(n)} ${BETA_LEVEL_LABELS[level] ?? level}`,
                    )
                    .join(" · ")
                : "No testers yet"
            }
          />
          <AnswerCard
            question="Active contributors"
            value={numberFmt.format(activeContributors)}
            caption={`of ${numberFmt.format(contributors.length)} total`}
          />
          <AnswerCard
            question="Active ambassadors"
            value={numberFmt.format(activeAmbassadors)}
            caption={`of ${numberFmt.format(ambassadors.length)} total`}
          />
          <AnswerCard
            question="Feature requests"
            value={numberFmt.format(featureRequests.length)}
            caption={`${numberFmt.format(totalFeatureVotes)} votes cast`}
          />
        </div>

        <Section
          question="What does the community most want us to build?"
          hint="Top feature requests by votes."
        >
          {topFeatureRequests.length === 0 ? (
            <Empty>No feature requests yet.</Empty>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {topFeatureRequests.map((request) => (
                <li
                  key={request.id}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--brand-ink-admin)]">
                      {request.title}
                    </p>
                    <p className="truncate text-xs capitalize text-[var(--brand-gray-admin)]">
                      {request.status.replace(/[_-]+/g, " ")}
                    </p>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--brand-navy)]/5 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[var(--brand-navy)]">
                    {numberFmt.format(request.votes ?? 0)}
                    <span className="font-normal text-[var(--brand-gray-admin)]">
                      {(request.votes ?? 0) === 1 ? "vote" : "votes"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// Funnel bar — tinted with the same per-status palette as the StatusBadge so
// the pipeline reads consistently with the rest of admin.
// ----------------------------------------------------------------------------
function FunnelBar({
  status,
  count,
  max,
}: {
  status: ApplicationStatus;
  count: number;
  max: number;
}) {
  const style = STATUS_BADGE[status];
  const pct = max > 0 ? Math.round((count / max) * 100) : 0;
  return (
    <li>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="truncate text-[var(--brand-ink-admin)]">
          {STATUS_LABELS[status]}
        </span>
        <span className="shrink-0 tabular-nums text-[var(--brand-gray-admin)]">
          {numberFmt.format(count)}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-[var(--brand-navy)]/5">
        <div
          className="h-full rounded-full"
          style={{
            width: `${Math.max(pct, count > 0 ? 4 : 0)}%`,
            backgroundColor: style.fg,
          }}
        />
      </div>
    </li>
  );
}
