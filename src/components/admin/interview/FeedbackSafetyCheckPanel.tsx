"use client";

// FeedbackSafetyCheckPanel — renders the results of a safety check run on
// candidate feedback. Can be used as a presentational component (receives
// results as props) or an empty state when no check has been run yet.
// Colours: green = passed, amber = needs_review, red = failed.

interface FeedbackSafetyCheckPanelProps {
  safetyStatus: string;
  issues: string[];
  flaggedPhrases: string[];
  suggestedRewrites: string[];
}

function statusConfig(status: string): {
  label: string;
  bg: string;
  text: string;
  border: string;
  dot: string;
} {
  switch (status) {
    case "passed":
      return {
        label: "Passed",
        bg: "bg-green-50",
        text: "text-green-800",
        border: "border-green-200",
        dot: "bg-green-500",
      };
    case "needs_review":
      return {
        label: "Needs review",
        bg: "bg-amber-50",
        text: "text-amber-800",
        border: "border-amber-200",
        dot: "bg-amber-500",
      };
    case "failed":
      return {
        label: "Failed",
        bg: "bg-red-50",
        text: "text-red-800",
        border: "border-red-200",
        dot: "bg-red-500",
      };
    default:
      return {
        label: "Not checked",
        bg: "bg-[var(--brand-cream-admin)]",
        text: "text-[var(--brand-gray-admin)]",
        border: "border-[var(--border)]",
        dot: "bg-[var(--brand-gray-admin)]",
      };
  }
}

export function FeedbackSafetyCheckPanel({
  safetyStatus,
  issues,
  flaggedPhrases,
  suggestedRewrites,
}: FeedbackSafetyCheckPanelProps) {
  const cfg = statusConfig(safetyStatus);

  const hasIssues = issues.length > 0;
  const hasFlagged = flaggedPhrases.length > 0;
  const hasRewrites = suggestedRewrites.length > 0;

  return (
    <div
      className={`rounded-[var(--radius-md)] border ${cfg.border} ${cfg.bg} p-4`}
      role="region"
      aria-label="Safety check results"
    >
      {/* Status header */}
      <div className="flex items-center gap-2">
        <span
          className={`inline-block h-2 w-2 shrink-0 rounded-full ${cfg.dot}`}
          aria-hidden="true"
        />
        <p className={`text-sm font-semibold ${cfg.text}`}>
          Safety check: {cfg.label}
        </p>
      </div>

      {/* Issues */}
      {hasIssues && (
        <div className="mt-3">
          <p className="mb-1.5 text-xs font-medium uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
            Issues
          </p>
          <ul className="list-inside list-disc space-y-1 text-sm leading-relaxed text-[var(--brand-gray-admin)]">
            {issues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Flagged phrases */}
      {hasFlagged && (
        <div className="mt-3">
          <p className="mb-1.5 text-xs font-medium uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
            Flagged phrases
          </p>
          <ul className="space-y-1">
            {flaggedPhrases.map((phrase, i) => (
              <li
                key={i}
                className="rounded bg-red-100 px-2 py-0.5 font-mono text-xs text-red-800"
              >
                &ldquo;{phrase}&rdquo;
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Suggested rewrites */}
      {hasRewrites && (
        <div className="mt-3">
          <p className="mb-1.5 text-xs font-medium uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
            Suggested rewrites
          </p>
          <ul className="space-y-1.5 text-sm leading-relaxed text-[var(--brand-gray-admin)]">
            {suggestedRewrites.map((rewrite, i) => (
              <li key={i} className="rounded bg-white/60 px-2.5 py-1.5 ring-1 ring-inset ring-[var(--border)]">
                {rewrite}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* All clear */}
      {safetyStatus === "passed" && !hasIssues && !hasFlagged && (
        <p className="mt-2 text-sm text-green-700">
          No issues found. This feedback is ready for approval.
        </p>
      )}
    </div>
  );
}
