"use client";

// DecisionDropdown — admin sets post-interview recommendation.
// On success, calls router.refresh() to re-render the server component.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  INTERVIEW_DECISIONS,
  INTERVIEW_DECISION_LABELS,
  type InterviewDecision,
} from "./types";

interface DecisionDropdownProps {
  interviewId: string;
  /** The currently-stored decision value, or null if not yet set. */
  currentDecision: string | null;
}

type MessageState = { kind: "ok" | "error"; text: string } | null;

// Map the DB-stored decision value to a typed enum value, defaulting to a
// safe sentinel so the <select> always has a valid controlled value.
function resolveInitial(raw: string | null): InterviewDecision | "" {
  if (!raw) return "";
  if ((INTERVIEW_DECISIONS as string[]).includes(raw)) {
    return raw as InterviewDecision;
  }
  return "";
}

export function DecisionDropdown({
  interviewId,
  currentDecision,
}: DecisionDropdownProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [decision, setDecision] = useState<InterviewDecision | "">(
    resolveInitial(currentDecision),
  );
  const [message, setMessage] = useState<MessageState>(null);

  function handleSave() {
    if (!decision) {
      setMessage({ kind: "error", text: "Please select a decision first." });
      return;
    }
    setMessage(null);
    startTransition(async () => {
      try {
        const res = await fetch(
          `/api/admin/interviews/${interviewId}/decision`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ decision }),
          },
        );
        if (!res.ok) {
          const data = await res.json().catch(() => ({ error: "Unknown error." }));
          setMessage({
            kind: "error",
            text:
              (data as { error?: string }).error ??
              `Save failed (${res.status}).`,
          });
          return;
        }
        setMessage({ kind: "ok", text: "Decision saved." });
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

  const showFeedbackHint =
    decision === "not_selected" || decision === "reject";

  return (
    <div className="space-y-4">
      <div className="max-w-sm">
        <label htmlFor="interview-decision" className={labelClass}>
          Decision
        </label>
        <select
          id="interview-decision"
          value={decision}
          disabled={isPending}
          onChange={(e) => setDecision(e.target.value as InterviewDecision | "")}
          className={inputClass}
        >
          <option value="">— select a decision —</option>
          {INTERVIEW_DECISIONS.map((d) => (
            <option key={d} value={d}>
              {INTERVIEW_DECISION_LABELS[d]}
            </option>
          ))}
        </select>
      </div>

      {showFeedbackHint && (
        <p className="rounded-[var(--radius-md)] bg-[var(--brand-cream-admin)] px-3 py-2 text-xs leading-relaxed text-[var(--brand-gray-admin)] ring-1 ring-inset ring-[var(--border)]">
          Setting &ldquo;Not selected&rdquo; or &ldquo;Reject&rdquo; lets you
          generate candidate feedback (a separate, admin-approved step).
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={isPending || !decision}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {isPending ? "Saving…" : "Save decision"}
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
