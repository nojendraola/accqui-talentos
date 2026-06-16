"use client";

// InterviewScorecard — admin scorecard form with 0-10 dimension scores,
// 0-100 overall, a recommendation, and notes. All state driven from input
// change handlers — never setState inside useEffect.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ScorecardRow } from "./types";

interface InterviewScorecardProps {
  interviewId: string;
  scorecard: ScorecardRow | null;
}

interface ScorecardFields {
  communication_score: string;
  ownership_score: string;
  role_fit_score: string;
  problem_solving_score: string;
  mission_fit_score: string;
  reliability_score: string;
  overall_score: string;
  recommendation: string;
  notes: string;
}

function toFieldValue(n: number | null | undefined): string {
  return n != null ? String(n) : "";
}

const DIMENSION_FIELDS: Array<{
  key: keyof Omit<ScorecardFields, "overall_score" | "recommendation" | "notes">;
  label: string;
}> = [
  { key: "communication_score", label: "Communication" },
  { key: "ownership_score", label: "Ownership" },
  { key: "role_fit_score", label: "Role fit" },
  { key: "problem_solving_score", label: "Problem solving" },
  { key: "mission_fit_score", label: "Mission fit" },
  { key: "reliability_score", label: "Reliability" },
];

type MessageState = { kind: "ok" | "error"; text: string } | null;

export function InterviewScorecard({
  interviewId,
  scorecard,
}: InterviewScorecardProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<MessageState>(null);

  // Seed form state from the scorecard prop (stable at mount; router.refresh()
  // re-renders the server component which produces a fresh scorecard prop, so
  // the user sees updated values after save without a page reload).
  const [fields, setFields] = useState<ScorecardFields>({
    communication_score: toFieldValue(scorecard?.communication_score),
    ownership_score: toFieldValue(scorecard?.ownership_score),
    role_fit_score: toFieldValue(scorecard?.role_fit_score),
    problem_solving_score: toFieldValue(scorecard?.problem_solving_score),
    mission_fit_score: toFieldValue(scorecard?.mission_fit_score),
    reliability_score: toFieldValue(scorecard?.reliability_score),
    overall_score: toFieldValue(scorecard?.overall_score),
    recommendation: scorecard?.recommendation ?? "",
    notes: scorecard?.notes ?? "",
  });

  function setField(key: keyof ScorecardFields, value: string) {
    setFields((prev) => ({ ...prev, [key]: value }));
  }

  function parseScore(
    raw: string,
    max: number,
  ): number | null {
    if (!raw.trim()) return null;
    const n = parseInt(raw, 10);
    if (Number.isNaN(n)) return null;
    return Math.max(0, Math.min(max, n));
  }

  function handleSave() {
    setMessage(null);
    startTransition(async () => {
      try {
        const body = {
          communication_score: parseScore(fields.communication_score, 10),
          ownership_score: parseScore(fields.ownership_score, 10),
          role_fit_score: parseScore(fields.role_fit_score, 10),
          problem_solving_score: parseScore(fields.problem_solving_score, 10),
          mission_fit_score: parseScore(fields.mission_fit_score, 10),
          reliability_score: parseScore(fields.reliability_score, 10),
          overall_score: parseScore(fields.overall_score, 100),
          recommendation: fields.recommendation.trim() || null,
          notes: fields.notes.trim() || null,
        };

        const res = await fetch(
          `/api/admin/interviews/${interviewId}/scorecard`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        );

        if (!res.ok) {
          const data = await res.json().catch(() => ({ error: "Unknown error." }));
          setMessage({
            kind: "error",
            text: (data as { error?: string }).error ?? `Save failed (${res.status}).`,
          });
          return;
        }
        setMessage({ kind: "ok", text: "Scorecard saved." });
        router.refresh();
      } catch {
        setMessage({ kind: "error", text: "Could not reach the server." });
      }
    });
  }

  const inputClass =
    "w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] shadow-sm transition-colors focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40 disabled:opacity-60";

  const labelClass =
    "mb-1 block text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]";

  return (
    <div className="space-y-5">
      {/* 0-10 dimension scores */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {DIMENSION_FIELDS.map(({ key, label }) => (
          <div key={key}>
            <label htmlFor={`sc-${key}`} className={labelClass}>
              {label}
            </label>
            <input
              id={`sc-${key}`}
              type="number"
              min={0}
              max={10}
              step={1}
              inputMode="numeric"
              value={fields[key]}
              disabled={isPending}
              onChange={(e) => setField(key, e.target.value)}
              placeholder="0 to 10"
              className={inputClass}
            />
          </div>
        ))}
      </div>

      {/* Overall score */}
      <div className="max-w-xs">
        <label htmlFor="sc-overall" className={labelClass}>
          Overall score (0 to 100, optional)
        </label>
        <input
          id="sc-overall"
          type="number"
          min={0}
          max={100}
          step={1}
          inputMode="numeric"
          value={fields.overall_score}
          disabled={isPending}
          onChange={(e) => setField("overall_score", e.target.value)}
          placeholder="0 to 100"
          className={inputClass}
        />
      </div>

      {/* Recommendation */}
      <div>
        <label htmlFor="sc-recommendation" className={labelClass}>
          Recommendation
        </label>
        <input
          id="sc-recommendation"
          type="text"
          value={fields.recommendation}
          disabled={isPending}
          onChange={(e) => setField("recommendation", e.target.value)}
          placeholder="e.g. Strong hire, move to offer stage"
          className={inputClass}
        />
      </div>

      {/* Notes */}
      <div>
        <label htmlFor="sc-notes" className={labelClass}>
          Scorecard notes
        </label>
        <textarea
          id="sc-notes"
          rows={4}
          value={fields.notes}
          disabled={isPending}
          onChange={(e) => setField("notes", e.target.value)}
          placeholder="Additional context, caveats, or observations…"
          className={`${inputClass} resize-y leading-relaxed placeholder:text-[var(--brand-gray-admin)]/70`}
        />
      </div>

      {/* Save */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={isPending}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {isPending ? "Saving…" : "Save scorecard"}
        </button>
        {message && (
          <p
            aria-live="polite"
            role="status"
            className={
              message.kind === "error"
                ? "text-xs text-[#8A2C2C]"
                : "text-xs text-[var(--brand-gold)]"
            }
          >
            {message.text}
          </p>
        )}
      </div>
    </div>
  );
}
