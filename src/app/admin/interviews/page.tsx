// Interviews — Server Component (Phase 1E + scheduling panel).
//
// Sections:
//   1. "Ready to invite" — shortlisted applicants without an interview row yet,
//      each with an Approve button (creates the interview + emails the invite).
//   2. A date-ordered schedule: Today, Upcoming, Awaiting candidate (invited but
//      no time yet), and Past — each interview joined to its applicant, with the
//      controls to offer slots, record the booked time, meeting link, outcome,
//      and notes.
//
// Reads use supabaseServer() (RLS admin-read policies via is_admin()). Writes go
// through the co-located server actions. Navy/Gold throughout.
import Link from "next/link";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/constants/roles";
import { ApproveButton } from "@/components/admin/InterviewControls";
import { ReadUnavailable } from "@/components/admin/ReadUnavailable";
import type { OfferedSlot } from "@/modules/talent/interviews/domain/offered-slots";
import {
  INTERVIEW_OUTCOME_BADGE,
  INTERVIEW_OUTCOME_LABELS,
  type InterviewOutcome,
} from "@/lib/admin/status";

export const metadata: Metadata = { title: "Interviews" };

// Always reflect the live schedule (today/upcoming buckets depend on "now").
export const dynamic = "force-dynamic";

const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  // Pin UK time so server-rendered (UTC) and the admin's clock agree.
  timeZone: "Europe/London",
});

function roleSummary(roleInterests: string[] | null): string {
  const ids = (roleInterests ?? []).filter(Boolean);
  if (ids.length === 0) return "—";
  return ids.map((id) => ROLE_LABELS[id] ?? id).join(", ");
}

// Interview row shape from the select below.
type InterviewRow = {
  id: string;
  applicant_id: string;
  scheduled_at: string | null;
  meeting_url: string | null;
  offered_slots: unknown;
  outcome: InterviewOutcome;
  notes: string | null;
  approved_at: string | null;
  created_at: string;
};

// Outcomes that mean the interview is concluded → always filed under "Past".
const DONE_OUTCOMES = new Set<InterviewOutcome>([
  "passed",
  "failed",
  "no_show",
  "cancelled",
]);

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

type Bucket = "today" | "upcoming" | "awaiting" | "past";

function bucketOf(iv: InterviewRow, now: Date): Bucket {
  if (DONE_OUTCOMES.has(iv.outcome)) return "past";
  if (!iv.scheduled_at) return "awaiting";
  const d = new Date(iv.scheduled_at);
  if (Number.isNaN(d.getTime())) return "awaiting";
  if (sameLocalDay(d, now)) return "today";
  return d.getTime() > now.getTime() ? "upcoming" : "past";
}

export default async function InterviewsPage() {
  const supabase = await supabaseServer();
  const now = new Date();

  const { data: interviewRows, error: interviewsError } = await supabase
    .from("interviews")
    .select(
      "id, applicant_id, scheduled_at, meeting_url, offered_slots, outcome, notes, approved_at, created_at",
    );
  const interviews = (interviewRows ?? []) as InterviewRow[];

  // Shortlisted applicants — candidates for the "Ready to invite" list.
  const { data: shortlistedRows, error: shortlistedError } = await supabase
    .from("applicants")
    .select("id, full_name, email, role_interests, submitted_at")
    .eq("status", "shortlisted")
    .eq("draft", false)
    .order("submitted_at", { ascending: false, nullsFirst: false });
  const shortlisted = shortlistedRows ?? [];

  // Resolve applicant details for the interview rows in one query.
  const applicantIds = interviews.map((i) => i.applicant_id);
  const applicantById = new Map<
    string,
    { full_name: string; email: string; role_interests: string[] }
  >();
  let applicantsFailed = false;
  if (applicantIds.length > 0) {
    const { data: apps, error: applicantsError } = await supabase
      .from("applicants")
      .select("id, full_name, email, role_interests")
      .in("id", applicantIds);
    applicantsFailed = Boolean(applicantsError);
    for (const a of apps ?? []) {
      applicantById.set(a.id, {
        full_name: a.full_name,
        email: a.email,
        role_interests: a.role_interests ?? [],
      });
    }
  }

  const withInterview = new Set(applicantIds);
  const readyFailed = Boolean(interviewsError || shortlistedError);
  const scheduleFailed = Boolean(interviewsError || applicantsFailed);
  const readyToInvite = shortlisted.filter((a) => !withInterview.has(a.id));

  // Bucket + sort. Today/Upcoming ascending (soonest first); Awaiting by most
  // recently created; Past most-recent-first.
  const ms = (s: string | null): number => (s ? Date.parse(s) : 0);
  const buckets: Record<Bucket, InterviewRow[]> = {
    today: [],
    upcoming: [],
    awaiting: [],
    past: [],
  };
  for (const iv of interviews) buckets[bucketOf(iv, now)].push(iv);
  buckets.today.sort((a, b) => ms(a.scheduled_at) - ms(b.scheduled_at));
  buckets.upcoming.sort((a, b) => ms(a.scheduled_at) - ms(b.scheduled_at));
  buckets.awaiting.sort((a, b) => ms(b.created_at) - ms(a.created_at));
  buckets.past.sort(
    (a, b) => (ms(b.scheduled_at) || ms(b.created_at)) - (ms(a.scheduled_at) || ms(a.created_at)),
  );

  function renderInterview(iv: InterviewRow) {
    const applicant = applicantById.get(iv.applicant_id);
    const name = applicant?.full_name || "Unknown candidate";
    const email = applicant?.email ?? "";
    const outcome = iv.outcome;
    const badge = INTERVIEW_OUTCOME_BADGE[outcome];
    const offered: OfferedSlot[] = Array.isArray(iv.offered_slots)
      ? (iv.offered_slots as unknown as OfferedSlot[])
      : [];

    return (
      <article
        key={iv.id}
        className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
      >
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <Link
              href={`/admin/applications/${iv.applicant_id}`}
              className="text-base font-semibold text-[var(--brand-navy)] hover:underline"
            >
              {name}
            </Link>
            {email && (
              <p className="truncate text-xs text-[var(--brand-gray-admin)]">
                {email}
                {applicant ? ` · ${roleSummary(applicant.role_interests)}` : ""}
              </p>
            )}
            <p className="mt-1 text-xs text-[var(--brand-gray-admin)]">
              {iv.scheduled_at
                ? `Scheduled ${dateTimeFmt.format(new Date(iv.scheduled_at))}`
                : offered.length > 0
                  ? `${offered.length} slot${offered.length === 1 ? "" : "s"} offered, awaiting pick`
                  : "Not yet scheduled"}
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <span
              className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset"
              style={
                {
                  backgroundColor: badge.bg,
                  color: badge.fg,
                  "--tw-ring-color": badge.ring,
                } as React.CSSProperties
              }
            >
              {INTERVIEW_OUTCOME_LABELS[outcome]}
            </span>
            <a
              href={`/book/${iv.id}`}
              target="_blank"
              rel="noreferrer noopener"
              className="text-xs font-medium text-[var(--brand-gold)] hover:underline"
            >
              Booking page ↗
            </a>
          </div>
        </div>

        <div className="border-t border-[var(--border)] pt-3">
          <Link
            href={`/admin/applications/${iv.applicant_id}`}
            className="text-xs font-medium text-[var(--brand-navy)] hover:underline"
          >
            Open to schedule, reschedule or record the outcome →
          </Link>
        </div>
      </article>
    );
  }

  const SECTIONS: { key: Bucket; label: string }[] = [
    { key: "today", label: "Today" },
    { key: "upcoming", label: "Upcoming" },
    { key: "awaiting", label: "Awaiting candidate" },
    { key: "past", label: "Past" },
  ];
  const hasAnyInterview = interviews.length > 0;

  return (
    <div className="space-y-10">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Interviews
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Approve shortlisted candidates, offer them time slots, then track the
          schedule and record outcomes.
        </p>
      </header>

      {/* ── Ready to invite ─────────────────────────────────────────────── */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-[0.1em] text-[var(--brand-navy)]">
            Ready to invite
          </h2>
          <span className="text-xs text-[var(--brand-gray-admin)]">
            {readyFailed ? "Unavailable" : `${readyToInvite.length} ${readyToInvite.length === 1 ? "candidate" : "candidates"}`}
          </span>
        </div>

        <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          {readyFailed ? <ReadUnavailable subject="candidates ready to invite" /> : readyToInvite.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
              No shortlisted candidates waiting. Shortlist someone from{" "}
              <Link
                href="/admin/applications?status=shortlisted"
                className="font-medium text-[var(--brand-gold)] hover:underline"
              >
                Applications
              </Link>{" "}
              and they&apos;ll appear here.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {readyToInvite.map((a) => (
                <li
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-6 py-4"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/admin/applications/${a.id}`}
                      className="font-medium text-[var(--brand-ink-admin)] hover:text-[var(--brand-navy)]"
                    >
                      {a.full_name || "Unnamed candidate"}
                    </Link>
                    <p className="truncate text-xs text-[var(--brand-gray-admin)]">
                      {a.email} · {roleSummary(a.role_interests)}
                    </p>
                  </div>
                  <ApproveButton
                    applicantId={a.id}
                    candidateName={a.full_name || a.email}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* ── Schedule (date-ordered) ─────────────────────────────────────── */}
      {scheduleFailed ? <ReadUnavailable subject="the interview schedule" /> : !hasAnyInterview ? (
        <div className="rounded-[var(--radius-card)] border border-dashed border-[var(--border)] bg-white px-6 py-16 text-center">
          <p className="text-sm font-medium text-[var(--brand-navy)]">
            No interviews yet
          </p>
          <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
            Approve a shortlisted candidate above to start one.
          </p>
        </div>
      ) : (
        SECTIONS.filter((s) => buckets[s.key].length > 0).map((s) => (
          <section key={s.key} className="space-y-4">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-[0.1em] text-[var(--brand-navy)]">
                {s.label}
              </h2>
              <span className="text-xs text-[var(--brand-gray-admin)]">
                {buckets[s.key].length}
              </span>
            </div>
            <div className="space-y-5">{buckets[s.key].map(renderInterview)}</div>
          </section>
        ))
      )}
    </div>
  );
}
