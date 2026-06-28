"use client";

// Admin "Download AI review" control for a single application. Fetches the
// admin-only AI-review PDF route, turns the response into a blob, and triggers
// a download — so a failed export surfaces an inline error instead of
// navigating the admin away to a raw JSON 500. The review is internal/advisory.

import { useState } from "react";

export function DownloadAiReviewPdfButton({
  applicantId,
}: {
  applicantId: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/applications/${applicantId}/ai-review/pdf`);
      if (!res.ok) {
        let msg = "Couldn't generate the AI review PDF. Please try again.";
        try {
          const body = await res.json();
          if (body?.error) msg = body.error;
        } catch {
          // Non-JSON error body — keep the generic message.
        }
        setError(msg);
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") ?? "";
      const match = cd.match(/filename="([^"]+)"/);
      const filename = match?.[1] ?? `ai-review-${applicantId.slice(0, 8)}.pdf`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError("Couldn't reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={download}
        disabled={busy}
        className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-navy)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)] disabled:cursor-not-allowed disabled:opacity-45"
      >
        {busy ? "Preparing…" : "Download AI review"}
      </button>
      {error && (
        <p role="alert" className="max-w-[220px] text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
