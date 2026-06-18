"use client";

// Admin "Download PDF" control for a single application. Fetches the
// admin-only PDF route, turns the response into a blob, and triggers a
// download — so a failed export surfaces an inline error instead of
// navigating the admin away to a raw JSON 500.

import { useState } from "react";

export function DownloadApplicationPdfButton({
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
      const res = await fetch(`/api/admin/applications/${applicantId}/pdf`);
      if (!res.ok) {
        let msg = "Couldn't generate the PDF. Please try again.";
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
      const filename = match?.[1] ?? `application-${applicantId.slice(0, 8)}.pdf`;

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
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={download}
        disabled={busy}
        className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-navy)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)] disabled:cursor-not-allowed disabled:opacity-45"
      >
        {busy ? "Preparing…" : "Download PDF"}
      </button>
      {error && (
        <p role="alert" className="max-w-[220px] text-right text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
