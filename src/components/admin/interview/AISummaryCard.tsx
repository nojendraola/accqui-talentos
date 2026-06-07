"use client";

// AISummaryCard — read-only display of the AI-generated interview summary.
// This data is INTERNAL ONLY and must never be shown to candidates.
// Coerces all jsonb fields (ai_strengths, ai_weaknesses, ai_risk_flags,
// ai_suggested_follow_up_questions) to string[] defensively.

import { coerceJsonbArray } from "./types";
import type { InterviewRow } from "./types";

interface AISummaryCardProps {
  interview: Pick<
    InterviewRow,
    | "ai_summary"
    | "ai_strengths"
    | "ai_weaknesses"
    | "ai_risk_flags"
    | "ai_recommended_next_step"
    | "ai_suggested_follow_up_questions"
    | "ai_interview_score"
  >;
}

export function AISummaryCard({ interview }: AISummaryCardProps) {
  const {
    ai_summary,
    ai_strengths,
    ai_weaknesses,
    ai_risk_flags,
    ai_recommended_next_step,
    ai_suggested_follow_up_questions,
    ai_interview_score,
  } = interview;

  const strengths = coerceJsonbArray(ai_strengths);
  const weaknesses = coerceJsonbArray(ai_weaknesses);
  const riskFlags = coerceJsonbArray(ai_risk_flags);
  const followUpQuestions = coerceJsonbArray(ai_suggested_follow_up_questions);

  // No summary yet — render a muted empty state.
  if (!ai_summary) {
    return (
      <div className="space-y-3">
        <InternalNotice />
        <p className="text-sm text-[var(--brand-gray-admin)]">
          No AI summary yet. Save a transcript and use &ldquo;Generate AI
          summary&rdquo; above.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <InternalNotice />

      {/* Score + recommended next step */}
      <div className="flex flex-wrap items-baseline gap-4">
        {ai_interview_score != null && (
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
              AI score
            </p>
            <p className="mt-0.5 text-3xl font-semibold tabular-nums text-[var(--brand-navy)]">
              {ai_interview_score}
              <span className="ml-1 text-base font-normal text-[var(--brand-gray-admin)]">
                / 100
              </span>
            </p>
          </div>
        )}
        {ai_recommended_next_step && (
          <div className="flex-1">
            <p className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
              Recommended next step
            </p>
            <p className="mt-0.5 text-sm font-medium text-[var(--brand-navy)]">
              {ai_recommended_next_step}
            </p>
          </div>
        )}
      </div>

      {/* Summary prose */}
      <div>
        <p className="mb-1 text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
          Summary
        </p>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--brand-ink-admin)]">
          {ai_summary}
        </p>
      </div>

      {/* Strengths / weaknesses / risks in a grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <AiList
          label="Strengths"
          items={strengths}
          colour="text-[#1E6B40]"
          ringColour="ring-[#BFE6CD]"
          bgColour="bg-[#EAF7EF]"
        />
        <AiList
          label="Areas to consider"
          items={weaknesses}
          colour="text-[#7A5B12]"
          ringColour="ring-[#EAD9A8]"
          bgColour="bg-[#FBF6E9]"
        />
        <AiList
          label="Risk flags"
          items={riskFlags}
          colour="text-[#8A2C2C]"
          ringColour="ring-[#EFC9C9]"
          bgColour="bg-[#FBEDED]"
        />
      </div>

      {/* Follow-up questions */}
      {followUpQuestions.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
            Suggested follow-up questions
          </p>
          <ol className="list-inside list-decimal space-y-1.5">
            {followUpQuestions.map((q, i) => (
              <li
                key={i}
                className="text-sm leading-relaxed text-[var(--brand-ink-admin)]"
              >
                {q}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

// ── Sub-components ──────────────────────────────────────────────────────────

function InternalNotice() {
  return (
    <p className="rounded-[var(--radius-md)] bg-[var(--brand-navy)]/5 px-3 py-2 text-xs leading-relaxed text-[var(--brand-navy)] ring-1 ring-inset ring-[var(--brand-navy)]/10">
      AI summary is advisory only. The final decision must be made by an admin.
      This summary is internal and is never shown to the candidate.
    </p>
  );
}

function AiList({
  label,
  items,
  colour,
  ringColour,
  bgColour,
}: {
  label: string;
  items: string[];
  colour: string;
  ringColour: string;
  bgColour: string;
}) {
  if (items.length === 0) return null;
  return (
    <div
      className={`rounded-[var(--radius-md)] ${bgColour} p-3 ring-1 ring-inset ${ringColour}`}
    >
      <p className={`mb-2 text-xs font-semibold uppercase tracking-[0.08em] ${colour}`}>
        {label}
      </p>
      <ul className="space-y-1">
        {items.map((item, i) => (
          <li key={i} className={`text-xs leading-relaxed ${colour}`}>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
