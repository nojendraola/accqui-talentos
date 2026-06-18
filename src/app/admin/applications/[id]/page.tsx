// Candidate profile — Server Component.
// Pulls the whole picture for one applicant: overview, answers grouped by
// step, uploads (with short-lived signed URLs), AI review, interview, and the
// latest founder note. Reads use supabaseServer() (RLS admin-read), except
// signed-URL generation which needs the service role (supabaseAdmin).
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { authorizeAdmin } from "@/lib/admin/guards";
import { ROLE_LABELS } from "@/lib/constants/roles";
import { StatusControl } from "@/components/admin/StatusControl";
import { DownloadApplicationPdfButton } from "@/components/admin/DownloadApplicationPdfButton";
import { ApproveButton } from "@/components/admin/InterviewControls";
import { NotesEditor } from "@/components/admin/NotesEditor";
import { RunAiReviewButton } from "@/components/admin/RunAiReviewButton";
import { StatusTimeline } from "@/components/admin/StatusTimeline";
import {
  SCORE_DIMENSIONS,
  humaniseQuestionKey,
  isApplicationStatus,
  type ApplicationStatus,
} from "@/lib/admin/status";
import { InterviewWorkspace } from "@/components/admin/interview/InterviewWorkspace";

export const metadata: Metadata = { title: "Candidate" };

// Live pipeline data + signed upload URLs — never serve a cached render.
export const dynamic = "force-dynamic";

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function roleList(roleInterests: string[] | null): string[] {
  return (roleInterests ?? [])
    .filter(Boolean)
    .map((id) => ROLE_LABELS[id] ?? id);
}

export default async function CandidateProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // The /admin layout gates the tree, but this page also reads via the
  // service role (signed upload URLs), so re-check the admin session here.
  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const { id } = await params;
  const sp = await searchParams;

  // List context (status/q/sort/page) handed over by the pipeline list so the
  // back-link and next/previous links keep the founder inside the same
  // filtered, sorted view. Mirrors listHref() composition in ../page.tsx.
  const ctxStatusParam = firstParam(sp.status);
  const ctxStatus =
    ctxStatusParam && isApplicationStatus(ctxStatusParam)
      ? ctxStatusParam
      : undefined;
  const ctxQ = (firstParam(sp.q) ?? "").trim().slice(0, 200) || undefined;
  const ctxSort = firstParam(sp.sort) === "score" ? "score" : "submitted";
  const ctxPageParam = Number.parseInt(firstParam(sp.page) ?? "1", 10);
  const ctxPage =
    Number.isFinite(ctxPageParam) && ctxPageParam >= 1 ? ctxPageParam : 1;

  const ctxParams = new URLSearchParams();
  if (ctxStatus) ctxParams.set("status", ctxStatus);
  if (ctxQ) ctxParams.set("q", ctxQ);
  if (ctxSort === "score") ctxParams.set("sort", "score");
  if (ctxPage > 1) ctxParams.set("page", String(ctxPage));
  const ctxQs = ctxParams.toString();
  const ctxSuffix = ctxQs ? `?${ctxQs}` : "";
  const backHref = `/admin/applications${ctxSuffix}`;

  const supabase = await supabaseServer();

  const { data: applicant } = await supabase
    .from("applicants")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!applicant) notFound();

  // Next/previous applicant within the same status filter, walking the list's
  // canonical order (submitted_at DESC NULLS LAST, id ASC). Keyset, not
  // offset: two indexed lookups regardless of pipeline size. Applicants with
  // a null submitted_at can't anchor a keyset, so the nav simply hides.
  // Timestamps/uuids are double-quoted so PostgREST's or() parser treats the
  // `+`/`:` characters inside them as data.
  let prevId: string | null = null;
  let nextId: string | null = null;
  let adjacentFailed = false;
  if (applicant.submitted_at) {
    const ts = applicant.submitted_at;
    const neighbourQuery = () => {
      let nq = supabase.from("applicants").select("id").eq("draft", false);
      if (ctxStatus) nq = nq.eq("status", ctxStatus);
      return nq;
    };
    const [nextRes, prevRes] = await Promise.all([
      neighbourQuery()
        .or(`submitted_at.lt."${ts}",and(submitted_at.eq."${ts}",id.gt."${id}")`)
        .order("submitted_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: true })
        .limit(1)
        .maybeSingle(),
      neighbourQuery()
        .or(`submitted_at.gt."${ts}",and(submitted_at.eq."${ts}",id.lt."${id}")`)
        .order("submitted_at", { ascending: true })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (nextRes.error || prevRes.error) {
      // Quiet affordance, loud truth: say the nav failed rather than
      // pretending this candidate is the start/end of the list.
      console.error(
        "admin/applications/[id] adjacent read error:",
        nextRes.error ?? prevRes.error,
      );
      adjacentFailed = true;
    } else {
      nextId = nextRes.data?.id ?? null;
      prevId = prevRes.data?.id ?? null;
    }
  }

  // Parallel: answers, uploads, score, interview, latest founder note.
  const [answersRes, uploadsRes, scoreRes, interviewRes, noteRes] =
    await Promise.all([
      supabase
        .from("candidate_answers")
        .select("step, question_key, answer")
        .eq("applicant_id", id)
        .order("step", { ascending: true })
        .order("question_key", { ascending: true }),
      supabase
        .from("uploads")
        .select("id, kind, bucket, path, filename, mime_type, size_bytes")
        .eq("applicant_id", id)
        .order("created_at", { ascending: true }),
      // Newest-first + limit(1): .maybeSingle() ERRORS on >1 row, and a
      // duplicate row (or, below, a second interview) used to make the whole
      // panel silently vanish. 0016's unique index prevents new score
      // duplicates; the limit is belt-and-braces.
      supabase
        .from("candidate_scores")
        .select("*")
        .eq("applicant_id", id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      // Select all interview columns needed for the workspace.
      // New columns were added in migration 0003_voice_interview_feedback.
      // The select string must be a string literal so Supabase can infer the type.
      supabase
        .from("interviews")
        .select("id, scheduled_at, duration_minutes, meeting_url, offered_slots, outcome, notes, transcript_text, transcript_source, transcript_file_id, notion_source_url, ai_summary, ai_strengths, ai_weaknesses, ai_risk_flags, ai_recommended_next_step, ai_suggested_follow_up_questions, ai_interview_score, interviewer_notes, reviewed_by, reviewed_at, interview_recording_consent, interview_transcript_consent, feedback_processing_consent, consent_timestamp, feedback_generated, feedback_sent, feedback_report_id, approved_at, approved_by, cal_booking_id, scorecard, updated_at, created_at, applicant_id")
        .eq("applicant_id", id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("audit_logs")
        .select("after, created_at")
        .eq("entity_type", "applicant")
        .eq("entity_id", id)
        .eq("action", "applicant.note")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  const answers = answersRes.data ?? [];
  const uploads = uploadsRes.data ?? [];
  const score = scoreRes.data;
  const interview = interviewRes.data;

  // Identify the current viewer's role so we can gate super-admin actions
  // (approve + send feedback) in the UI. This runs in the same server render so
  // no round-trip is added — the supabase client is already initialised above.
  const {
    data: { user: currentUser },
  } = await supabase.auth.getUser();
  const profileRes = currentUser?.id
    ? await supabase
        .from("profiles")
        .select("role")
        .eq("id", currentUser.id)
        .maybeSingle()
    : { data: null };
  const isSuperAdmin = profileRes.data?.role === "super_admin";

  // If there is an interview row, load the latest scorecard AND the latest
  // candidate_feedback_reports row for it. Both are sequential (depend on
  // interview.id) but are single indexed lookups.
  const [scorecardRes, feedbackReportRes] = interview?.id
    ? await Promise.all([
        supabase
          .from("interview_scorecards")
          .select("*")
          .eq("interview_id", interview.id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("candidate_feedback_reports")
          .select("*")
          .eq("interview_id", interview.id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ])
    : [{ data: null }, { data: null }];

  const scorecard = scorecardRes.data ?? null;
  const feedbackReport = feedbackReportRes.data ?? null;

  // Feedback eligibility: candidate's application status must be "rejected".
  // Consent: interview.feedback_processing_consent must be explicitly true.
  const feedbackEligible = applicant.status === "rejected";
  const feedbackConsent = interview?.feedback_processing_consent === true;

  // Latest founder note (after = { note }).
  const noteAfter = noteRes.data?.after as { note?: string } | null;
  const currentNote = noteAfter?.note ?? "";
  const noteSavedAt = noteRes.data?.created_at ?? null;

  // Group answers by step.
  const stepsMap = new Map<number, { question_key: string; answer: string | null }[]>();
  for (const a of answers) {
    const list = stepsMap.get(a.step) ?? [];
    list.push({ question_key: a.question_key, answer: a.answer });
    stepsMap.set(a.step, list);
  }
  const steps = [...stepsMap.entries()].sort((x, y) => x[0] - y[0]);

  // Generate signed URLs for uploads (service role; access already gated).
  const signedUploads = await Promise.all(
    uploads.map(async (u) => {
      let url: string | null = null;
      try {
        const { data } = await supabaseAdmin()
          .storage.from(u.bucket)
          .createSignedUrl(u.path, 3600);
        url = data?.signedUrl ?? null;
      } catch {
        url = null;
      }
      return { ...u, url };
    }),
  );

  const roles = roleList(applicant.role_interests);

  const links: { label: string; href: string }[] = [
    applicant.linkedin_url && { label: "LinkedIn", href: applicant.linkedin_url },
    applicant.github_url && { label: "GitHub", href: applicant.github_url },
    applicant.portfolio_url && { label: "Portfolio", href: applicant.portfolio_url },
    applicant.twitter_url && { label: "Twitter / X", href: applicant.twitter_url },
  ].filter(Boolean) as { label: string; href: string }[];

  return (
    <div className="space-y-8">
      {applicant.draft && (
        <div
          role="note"
          className="rounded-[var(--radius-card)] border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <strong className="font-semibold">In progress application.</strong>{" "}
          This applicant has not submitted yet. Answers shown here are saved
          drafts.
        </div>
      )}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <Link
            href={backHref}
            className="text-xs font-medium text-[var(--brand-gray-admin)] transition-colors hover:text-[var(--brand-navy)]"
          >
            ← Applications
          </Link>
          {/* Quiet next/previous within the same status filter + sort context. */}
          {adjacentFailed ? (
            <p className="text-xs text-[var(--brand-gray-admin)]">
              Couldn&apos;t load adjacent applicants.
            </p>
          ) : prevId || nextId ? (
            <nav
              aria-label="Adjacent applicants"
              className="flex items-center gap-3 text-xs font-medium"
            >
              {prevId ? (
                <Link
                  href={`/admin/applications/${prevId}${ctxSuffix}`}
                  className="text-[var(--brand-gray-admin)] transition-colors hover:text-[var(--brand-navy)]"
                >
                  ← Previous
                </Link>
              ) : (
                <span
                  aria-hidden="true"
                  className="text-[var(--brand-gray-admin)]/40"
                >
                  ← Previous
                </span>
              )}
              {nextId ? (
                <Link
                  href={`/admin/applications/${nextId}${ctxSuffix}`}
                  className="text-[var(--brand-gray-admin)] transition-colors hover:text-[var(--brand-navy)]"
                >
                  Next →
                </Link>
              ) : (
                <span
                  aria-hidden="true"
                  className="text-[var(--brand-gray-admin)]/40"
                >
                  Next →
                </span>
              )}
            </nav>
          ) : null}
        </div>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
              {applicant.full_name || "Unnamed candidate"}
            </h1>
            <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
              {applicant.email || "No email recorded"}
              {applicant.submitted_at
                ? ` · submitted ${dateFmt.format(new Date(applicant.submitted_at))}`
                : " · draft"}
            </p>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <ApproveButton
              applicantId={id}
              candidateName={applicant.full_name || "this candidate"}
              label="Send booking link"
              pendingLabel="Sending…"
              doneLabel="Booking link sent ✓"
            />
            <DownloadApplicationPdfButton applicantId={id} />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Main column */}
        <div className="space-y-6 lg:col-span-2">
          {/* Overview */}
          <Card title="Overview">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
              <Detail label="Phone" value={applicant.phone} />
              <Detail label="City" value={applicant.city} />
              <Detail label="University" value={applicant.university} />
              <Detail label="Availability" value={applicant.availability} />
              <Detail label="Source" value={applicant.source} />
              <Detail label="Referrer" value={applicant.referrer} />
            </dl>

            {roles.length > 0 && (
              <div className="mt-5">
                <p className="mb-2 text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
                  Roles of interest
                </p>
                <div className="flex flex-wrap gap-2">
                  {roles.map((r) => (
                    <span
                      key={r}
                      className="rounded-full bg-[var(--brand-navy)]/5 px-3 py-1 text-xs font-medium text-[var(--brand-navy)] ring-1 ring-inset ring-[var(--brand-navy)]/10"
                    >
                      {r}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {links.length > 0 && (
              <div className="mt-5">
                <p className="mb-2 text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
                  Links
                </p>
                <div className="flex flex-wrap gap-3">
                  {links.map((l) => (
                    <a
                      key={l.label}
                      href={l.href}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-sm font-medium text-[var(--brand-gold)] hover:underline"
                    >
                      {l.label} ↗
                    </a>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-5 flex flex-wrap gap-x-6 gap-y-1 text-xs text-[var(--brand-gray-admin)]">
              <span>Beta consent: {applicant.consent_beta ? "Yes" : "No"}</span>
              <span>Community consent: {applicant.consent_community ? "Yes" : "No"}</span>
              <span>Research consent: {applicant.consent_research ? "Yes" : "No"}</span>
            </div>
          </Card>

          {/* Answers grouped by step */}
          {steps.length > 0 && (
            <Card title="Application answers">
              <div className="space-y-6">
                {steps.map(([step, items]) => (
                  <div key={step}>
                    <h3 className="mb-3 text-xs font-semibold uppercase tracking-[0.12em] text-[var(--brand-navy)]">
                      Step {step}
                    </h3>
                    <dl className="space-y-3">
                      {items.map((item) => (
                        <div
                          key={item.question_key}
                          className="rounded-[var(--radius-md)] bg-[var(--brand-cream-admin)]/60 p-3.5"
                        >
                          <dt className="text-sm font-medium text-[var(--brand-ink-admin)]">
                            {humaniseQuestionKey(item.question_key)}
                          </dt>
                          <dd className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-[var(--brand-gray-admin)]">
                            {item.answer?.trim() || "—"}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Uploads */}
          <Card title="Uploads">
            {signedUploads.length === 0 ? (
              <p className="text-sm text-[var(--brand-gray-admin)]">No uploads.</p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {signedUploads.map((u) => (
                  <li
                    key={u.id}
                    className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--brand-ink-admin)]">
                        {u.filename}
                      </p>
                      <p className="text-xs text-[var(--brand-gray-admin)]">
                        {u.kind}
                        {u.size_bytes
                          ? ` · ${Math.round(u.size_bytes / 1024)} KB`
                          : ""}
                      </p>
                    </div>
                    {u.url ? (
                      <a
                        href={u.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="shrink-0 text-sm font-medium text-[var(--brand-gold)] hover:underline"
                      >
                        Open ↗
                      </a>
                    ) : (
                      <span className="shrink-0 text-xs text-[var(--brand-gray-admin)]">
                        Unavailable
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* AI review */}
          <Card title="AI review">
            {score ? (
              <div className="space-y-5">
                <div className="flex items-baseline gap-3">
                  <span className="text-4xl font-semibold tabular-nums text-[var(--brand-navy)]">
                    {score.total_score ?? "—"}
                  </span>
                  <span className="text-sm text-[var(--brand-gray-admin)]">
                    total score
                    {score.recommended_role
                      ? ` · recommended: ${ROLE_LABELS[score.recommended_role] ?? score.recommended_role}`
                      : ""}
                  </span>
                </div>

                {/* Sub-scores */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {SCORE_DIMENSIONS.map((dim) => {
                    const val = score[dim.key] as number | null;
                    return (
                      <div
                        key={String(dim.key)}
                        className="rounded-[var(--radius-md)] bg-[var(--brand-cream-admin)]/60 p-3"
                      >
                        <p className="text-[11px] uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                          {dim.label}
                        </p>
                        <p className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--brand-navy)]">
                          {val ?? "—"}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {score.summary && (
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--brand-gray-admin)]">
                    {score.summary}
                  </p>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <ScoreList label="Strengths" items={score.strengths} />
                  <ScoreList label="Weaknesses" items={score.weaknesses} />
                  <ScoreList label="Risks" items={score.risks} />
                  <ScoreList
                    label="Suggested questions"
                    items={score.suggested_questions}
                  />
                </div>

                {score.model && (
                  <p className="text-[11px] text-[var(--brand-gray-admin)]">
                    {score.model} · {dateTimeFmt.format(new Date(score.created_at))}
                  </p>
                )}
              </div>
            ) : (
              <p className="mb-4 text-sm text-[var(--brand-gray-admin)]">
                No AI review yet.
              </p>
            )}
            <div className="mt-4">
              <RunAiReviewButton applicantId={id} hasExistingReview={!!score} />
            </div>
          </Card>

          {/* Interview */}
          {interview && (
            <Card title="Interview">
              {/* Existing read-only details — preserved */}
              <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                <Detail
                  label="Scheduled"
                  value={
                    interview.scheduled_at
                      ? dateTimeFmt.format(new Date(interview.scheduled_at))
                      : null
                  }
                />
                <Detail
                  label="Duration"
                  value={
                    interview.duration_minutes
                      ? `${interview.duration_minutes} min`
                      : null
                  }
                />
                <Detail label="Outcome" value={interview.outcome} />
                <div>
                  <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
                    Meeting
                  </dt>
                  <dd className="mt-1 text-sm">
                    {interview.meeting_url ? (
                      <a
                        href={interview.meeting_url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="font-medium text-[var(--brand-gold)] hover:underline"
                      >
                        Join link ↗
                      </a>
                    ) : (
                      <span className="text-[var(--brand-gray-admin)]">—</span>
                    )}
                  </dd>
                </div>
              </dl>
              {interview.notes && (
                <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-[var(--brand-gray-admin)]">
                  {interview.notes}
                </p>
              )}

              {/* Interview workspace — transcript, AI summary, scorecard, decision */}
              <InterviewWorkspace
                interviewId={interview.id}
                applicantId={id}
                interview={interview}
                scorecard={scorecard}
                feedbackReport={feedbackReport}
                isSuperAdmin={isSuperAdmin}
                feedbackEligible={feedbackEligible}
                feedbackConsent={feedbackConsent}
              />
            </Card>
          )}
        </div>

        {/* Sidebar: status + notes */}
        <div className="space-y-6">
          <Card title={null}>
            <StatusControl
              applicantId={id}
              status={applicant.status as ApplicationStatus}
            />
          </Card>
          <Card title={null}>
            <NotesEditor
              applicantId={id}
              initialNote={currentNote}
              lastSavedAt={noteSavedAt}
            />
          </Card>
          {/* Status history — async Server Component; renders its own panel. */}
          <StatusTimeline applicantId={id} />
        </div>
      </div>
    </div>
  );
}

function Card({
  title,
  children,
}: {
  title: string | null;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
      {title && (
        <h2 className="mb-4 text-sm font-semibold text-[var(--brand-navy)]">
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
        {label}
      </dt>
      <dd className="mt-1 text-sm text-[var(--brand-ink-admin)]">
        {value?.trim() || "—"}
      </dd>
    </div>
  );
}

function ScoreList({
  label,
  items,
}: {
  label: string;
  items: string[] | null;
}) {
  if (!items || items.length === 0) return null;
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
        {label}
      </p>
      <ul className="list-inside list-disc space-y-1 text-sm leading-relaxed text-[var(--brand-gray-admin)]">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
