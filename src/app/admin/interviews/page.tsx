// Interviews — Server Component (Phase 1E).
//
// Two sections:
//   1. "Ready to invite" — shortlisted applicants without an interview row yet,
//      each with an Approve button (creates the interview + emails the invite).
//   2. "Interviews" — every interviews row joined to its applicant, with
//      controls to record the booked time, meeting link, outcome, and notes.
//
// Reads use supabaseServer() (RLS admin-read policies via is_admin()). Writes
// go through the co-located server actions. The /admin layout already wraps the
// tree in data-brand="admin" and provides the sidebar nav (Interviews link
// exists). Navy/Gold throughout.
import Link from "next/link";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/constants/roles";
import {
  ApproveButton,
  InterviewRecordControls,
} from "@/components/admin/InterviewControls";
import {
  INTERVIEW_OUTCOME_BADGE,
  INTERVIEW_OUTCOME_LABELS,
  type InterviewOutcome,
} from "@/lib/admin/status";

export const metadata: Metadata = { title: "Interviews" };

const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function roleSummary(roleInterests: string[] | null): string {
  const ids = (roleInterests ?? []).filter(Boolean);
  if (ids.length === 0) return "—";
  return ids.map((id) => ROLE_LABELS[id] ?? id).join(", ");
}

export default async function InterviewsPage() {
  const supabase = await supabaseServer();

  // All interviews, newest first.
  const { data: interviewRows } = await supabase
    .from("interviews")
    .select(
      "id, applicant_id, scheduled_at, meeting_url, outcome, notes, approved_at, created_at",
    )
    .order("created_at", { ascending: false });
  const interviews = interviewRows ?? [];

  // Shortlisted applicants — candidates for the "Ready to invite" list.
  const { data: shortlistedRows } = await supabase
    .from("applicants")
    .select("id, full_name, email, role_interests, submitted_at")
    .eq("status", "shortlisted")
    .eq("draft", false)
    .order("submitted_at", { ascending: false, nullsFirst: false });
  const shortlisted = shortlistedRows ?? [];

  // Resolve applicant details for the interview rows in one query (the schema
  // has no PostgREST embed configured, so we join client-side by id — same
  // approach as the applications list).
  const applicantIds = interviews.map((i) => i.applicant_id);
  const applicantById = new Map<
    string,
    { full_name: string; email: string; role_interests: string[] }
  >();
  if (applicantIds.length > 0) {
    const { data: apps } = await supabase
      .from("applicants")
      .select("id, full_name, email, role_interests")
      .in("id", applicantIds);
    for (const a of apps ?? []) {
      applicantById.set(a.id, {
        full_name: a.full_name,
        email: a.email,
        role_interests: a.role_interests ?? [],
      });
    }
  }

  // "Ready to invite" = shortlisted applicants not already in the interviews
  // set. (Defensive — a shortlisted candidate normally has no interview yet.)
  const withInterview = new Set(applicantIds);
  const readyToInvite = shortlisted.filter((a) => !withInterview.has(a.id));

  return (
    <div className="space-y-10">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Interviews
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Approve shortlisted candidates, then record the booked time and outcome.
        </p>
      </header>

      {/* ── Ready to invite ─────────────────────────────────────────────── */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-[0.1em] text-[var(--brand-navy)]">
            Ready to invite
          </h2>
          <span className="text-xs text-[var(--brand-gray-admin)]">
            {readyToInvite.length}{" "}
            {readyToInvite.length === 1 ? "candidate" : "candidates"}
          </span>
        </div>

        <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          {readyToInvite.length === 0 ? (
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

      {/* ── Interviews ──────────────────────────────────────────────────── */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-[0.1em] text-[var(--brand-navy)]">
            Interviews
          </h2>
          <span className="text-xs text-[var(--brand-gray-admin)]">
            {interviews.length}{" "}
            {interviews.length === 1 ? "interview" : "interviews"}
          </span>
        </div>

        {interviews.length === 0 ? (
          <div className="rounded-[var(--radius-card)] border border-dashed border-[var(--border)] bg-white px-6 py-16 text-center">
            <p className="text-sm font-medium text-[var(--brand-navy)]">
              No interviews yet
            </p>
            <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
              Approve a shortlisted candidate above to start one.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {interviews.map((iv) => {
              const applicant = applicantById.get(iv.applicant_id);
              const name = applicant?.full_name || "Unknown candidate";
              const email = applicant?.email ?? "";
              const outcome = iv.outcome as InterviewOutcome;
              const badge = INTERVIEW_OUTCOME_BADGE[outcome];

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
                          {applicant
                            ? ` · ${roleSummary(applicant.role_interests)}`
                            : ""}
                        </p>
                      )}
                      <p className="mt-1 text-xs text-[var(--brand-gray-admin)]">
                        {iv.scheduled_at
                          ? `Scheduled ${dateTimeFmt.format(new Date(iv.scheduled_at))}`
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
                      {/* Candidate booking link (the capability is the id). */}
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

                  <InterviewRecordControls
                    interviewId={iv.id}
                    scheduledAt={iv.scheduled_at}
                    meetingUrl={iv.meeting_url}
                    outcome={outcome}
                    notes={iv.notes}
                  />
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
