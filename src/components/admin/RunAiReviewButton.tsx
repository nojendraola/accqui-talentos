"use client";

// Triggers the AI review for a candidate by POSTing to /api/ai-review
// (built by another agent). Shows loading, refreshes the route on success so
// the new candidate_scores row renders, and handles 503 (no API key
// configured) with a friendly message.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export function RunAiReviewButton({
  applicantId,
  hasExistingReview,
}: {
  applicantId: string;
  hasExistingReview: boolean;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ kind: "info" | "error"; text: string } | null>(
    null,
  );
  const [isPending, startTransition] = useTransition();

  async function run() {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch("/api/ai-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicantId }),
      });

      if (res.status === 503) {
        setMessage({ kind: "info", text: "AI review not configured yet." });
        return;
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        setMessage({
          kind: "error",
          text: detail?.slice(0, 200) || `Review failed (${res.status}).`,
        });
        return;
      }

      // Success — pull the fresh score into the page.
      startTransition(() => router.refresh());
      setMessage({ kind: "info", text: "Review complete." });
    } catch {
      setMessage({ kind: "error", text: "Could not reach the review service." });
    } finally {
      setLoading(false);
    }
  }

  const busy = loading || isPending;

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={run}
        disabled={busy}
        className="inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border border-[var(--brand-gold)]/60 bg-[var(--brand-gold)]/10 px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-gold)]/20 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy
          ? "Running review…"
          : hasExistingReview
            ? "Re-run AI review"
            : "Run AI review"}
      </button>
      {message && (
        <p
          aria-live="polite"
          className={
            message.kind === "error"
              ? "text-xs text-[#8A2C2C]"
              : "text-xs text-[var(--brand-gray-admin)]"
          }
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
