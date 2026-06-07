"use client";

// InterviewWorkspace — orchestrator component for the interview panel on the
// candidate profile page. Mounts four sub-sections in stacked Navy/Gold cards:
//   1. TranscriptInput  — paste or upload a transcript
//   2. AISummaryCard    — AI-generated interview intelligence (internal only)
//   3. InterviewScorecard — structured admin scoring form
//   4. DecisionDropdown — post-interview recommendation
//
// Props are passed through from the server component and are stable across
// the life of this component (router.refresh() re-renders the server tree).

import { TranscriptInput } from "./TranscriptInput";
import { AISummaryCard } from "./AISummaryCard";
import { InterviewScorecard } from "./InterviewScorecard";
import { DecisionDropdown } from "./DecisionDropdown";
import { CandidateFeedbackEditor } from "./CandidateFeedbackEditor";
import type { InterviewRow, ScorecardRow } from "./types";
import type { Database } from "@/lib/supabase/types";

type FeedbackRow = Database["public"]["Tables"]["candidate_feedback_reports"]["Row"];

interface InterviewWorkspaceProps {
  interviewId: string;
  applicantId: string;
  interview: InterviewRow;
  scorecard: ScorecardRow | null;
  /** Latest candidate_feedback_reports row for this interview, or null. */
  feedbackReport: FeedbackRow | null;
  /** True when the viewing admin has role === "super_admin". */
  isSuperAdmin: boolean;
  /** True when the applicant's status is "rejected" (feedback eligible). */
  feedbackEligible: boolean;
  /** True when interview.feedback_processing_consent is true. */
  feedbackConsent: boolean;
}

export function InterviewWorkspace({
  interviewId,
  applicantId,
  interview,
  scorecard,
  feedbackReport,
  isSuperAdmin,
  feedbackEligible,
  feedbackConsent,
}: InterviewWorkspaceProps) {
  return (
    <div className="mt-6 space-y-4 border-t border-[var(--border)] pt-6">
      <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--brand-navy)]">
        Interview workspace
      </h3>

      {/* Transcript */}
      <WorkspaceCard title="Transcript">
        <TranscriptInput
          interviewId={interviewId}
          initialTranscript={interview.transcript_text}
        />
      </WorkspaceCard>

      {/* AI summary — internal only */}
      <WorkspaceCard title="AI summary">
        <AISummaryCard interview={interview} />
      </WorkspaceCard>

      {/* Scorecard */}
      <WorkspaceCard title="Scorecard">
        <InterviewScorecard interviewId={interviewId} scorecard={scorecard} />
      </WorkspaceCard>

      {/* Post-interview decision */}
      <WorkspaceCard title="Decision">
        <DecisionDropdown
          interviewId={interviewId}
          currentDecision={interview.outcome ?? null}
        />
      </WorkspaceCard>

      {/* Candidate feedback — visible whenever there is an interview, gated by eligibility inside the editor */}
      <WorkspaceCard title="Candidate feedback">
        <CandidateFeedbackEditor
          interviewId={interviewId}
          applicantId={applicantId}
          feedbackReport={feedbackReport}
          isSuperAdmin={isSuperAdmin}
          eligible={feedbackEligible}
          consentGiven={feedbackConsent}
        />
      </WorkspaceCard>
    </div>
  );
}

function WorkspaceCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
      <h4 className="mb-4 text-sm font-semibold text-[var(--brand-navy)]">
        {title}
      </h4>
      {children}
    </section>
  );
}
