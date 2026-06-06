"use client";

// GDPR self-service component for the applicant portal.
//
// Renders three actions:
//   1. Download my data — calls exportMyData(), receives JSON string, triggers
//      a client-side Blob download so no file is ever hosted on our servers.
//   2. Request deletion — requires an explicit confirm step before calling
//      requestDeletion(), then shows a calm confirmation.
//   3. Correct information / withdraw consent — a mailto: link. These actions
//      require a human review and are handled by the founder within 30 days.
//
// Mission brand: hard edges, 2–3px ink borders, uppercase tracked labels,
// DM Serif Display headings. No extra dependencies.

import { useState, useTransition } from "react";
import { exportMyData, requestDeletion } from "@/app/portal/data/actions";

interface DataRightsProps {
  /** ISO string if already set, or null. */
  deletionRequestedAt: string | null;
  /** ISO string if already set, or null. */
  exportRequestedAt: string | null;
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

export function DataRights({ deletionRequestedAt, exportRequestedAt }: DataRightsProps) {
  // Download state
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportDone, setExportDone] = useState(false);
  const [isExporting, startExport] = useTransition();

  // Deletion state
  const [deletionStage, setDeletionStage] = useState<
    "idle" | "confirm" | "done"
  >(deletionRequestedAt ? "done" : "idle");
  const [deletionError, setDeletionError] = useState<string | null>(null);
  const [isDeleting, startDeletion] = useTransition();

  // ── Download ──────────────────────────────────────────────────────────────

  function handleDownload() {
    setExportError(null);
    startExport(async () => {
      const result = await exportMyData();
      if (!result.ok) {
        setExportError(result.error);
        return;
      }

      // Trigger a client-side file download — no URL is hosted.
      const blob = new Blob([result.json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "accqui-my-data.json";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setExportDone(true);
    });
  }

  // ── Deletion ──────────────────────────────────────────────────────────────

  function handleDeletionConfirm() {
    setDeletionError(null);
    startDeletion(async () => {
      const result = await requestDeletion();
      if (!result.ok) {
        setDeletionError(result.error);
        setDeletionStage("idle");
        return;
      }
      setDeletionStage("done");
    });
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col gap-px" style={{ border: "2px solid var(--brand-ink)", background: "var(--brand-ink)" }}>
      {/* Download */}
      <section className="p-8 md:p-10" style={{ background: "var(--brand-cream)" }}>
        <div
          className="text-[11px] font-bold uppercase tracking-[0.22em] mb-4 flex items-center gap-3"
          style={{ color: "var(--brand-rust)" }}
        >
          <span aria-hidden className="inline-block w-8 h-[2px]" style={{ background: "var(--brand-rust)" }} />
          Download my data
        </div>
        <p className="text-base leading-relaxed mb-6" style={{ color: "var(--brand-gray)" }}>
          This produces a JSON file of everything we hold: your application, answers,
          research responses, and a list of any files you uploaded. File bytes are not
          included — write to{" "}
          <a
            href="mailto:hello@accqui.com"
            className="underline underline-offset-4"
            style={{ color: "var(--brand-ink)" }}
          >
            hello@accqui.com
          </a>{" "}
          if you&apos;d like copies of specific files.
        </p>

        {exportRequestedAt && !exportDone && (
          <p className="text-sm mb-5 px-4 py-3 border-l-2" style={{ borderColor: "var(--brand-gray)", color: "var(--brand-gray)" }}>
            You last downloaded your data on {formatDate(exportRequestedAt)}.
          </p>
        )}

        {exportDone ? (
          <p
            className="text-sm px-4 py-3 border-l-2"
            style={{ borderColor: "var(--brand-forest)", color: "var(--brand-forest)" }}
          >
            Your file has downloaded. Keep it somewhere safe — it contains personal
            information. You can download again at any time.
          </p>
        ) : (
          <button
            type="button"
            onClick={handleDownload}
            disabled={isExporting}
            aria-busy={isExporting}
            className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] border-2 transition-colors disabled:opacity-50 hover:bg-[var(--brand-rust)] hover:border-[var(--brand-rust)] hover:text-[var(--brand-cream)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ borderColor: "var(--brand-ink)", color: "var(--brand-ink)" }}
          >
            {isExporting ? "Gathering your data…" : "Download my data →"}
          </button>
        )}

        {exportError && (
          <p
            role="alert"
            className="mt-4 text-sm px-4 py-3 border-l-2"
            style={{ borderColor: "var(--brand-rust)", color: "var(--brand-rust)" }}
          >
            {exportError}
          </p>
        )}
      </section>

      {/* Deletion */}
      <section className="p-8 md:p-10" style={{ background: "var(--brand-paper)" }}>
        <div
          className="text-[11px] font-bold uppercase tracking-[0.22em] mb-4 flex items-center gap-3"
          style={{ color: "var(--brand-ink)" }}
        >
          <span aria-hidden className="inline-block w-8 h-[2px]" style={{ background: "var(--brand-ink)" }} />
          Request deletion
        </div>

        {deletionStage === "done" ? (
          <div>
            <p
              className="text-base leading-relaxed mb-3"
              style={{ color: "var(--brand-ink)" }}
            >
              Your deletion request has been received.
            </p>
            <p className="text-sm leading-relaxed" style={{ color: "var(--brand-gray)" }}>
              We&apos;ll remove your data within 30 days, as required by UK GDPR. You&apos;ll
              receive a confirmation email once it&apos;s done. If you have any questions
              in the meantime, write to{" "}
              <a
                href="mailto:hello@accqui.com"
                className="underline underline-offset-4"
                style={{ color: "var(--brand-ink)" }}
              >
                hello@accqui.com
              </a>
              .
              {deletionRequestedAt && (
                <span className="block mt-2" style={{ color: "var(--brand-gray)" }}>
                  Originally requested on {formatDate(deletionRequestedAt)}.
                </span>
              )}
            </p>
          </div>
        ) : deletionStage === "confirm" ? (
          <div>
            <p className="text-base leading-relaxed mb-6" style={{ color: "var(--brand-ink)" }}>
              Are you sure? We&apos;ll queue your data for deletion within 30 days. This
              includes your application, answers, uploaded files, and research
              responses. We may retain anonymised analytics and audit logs as
              required by law.
            </p>
            <div className="flex flex-wrap gap-4">
              <button
                type="button"
                onClick={handleDeletionConfirm}
                disabled={isDeleting}
                aria-busy={isDeleting}
                className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors disabled:opacity-50 hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
              >
                {isDeleting ? "Sending request…" : "Yes, request deletion →"}
              </button>
              <button
                type="button"
                onClick={() => setDeletionStage("idle")}
                disabled={isDeleting}
                className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] border-2 transition-colors disabled:opacity-50 hover:bg-[var(--brand-paper-2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ borderColor: "var(--brand-ink)", color: "var(--brand-ink)" }}
              >
                Cancel
              </button>
            </div>
            {deletionError && (
              <p
                role="alert"
                className="mt-4 text-sm px-4 py-3 border-l-2"
                style={{ borderColor: "var(--brand-rust)", color: "var(--brand-rust)" }}
              >
                {deletionError}
              </p>
            )}
          </div>
        ) : (
          <div>
            <p className="text-base leading-relaxed mb-6" style={{ color: "var(--brand-gray)" }}>
              Under UK GDPR you have the right to have your personal data removed.
              Requesting deletion here flags your account — we action it within 30
              days and send you a confirmation. We may retain anonymised analytics
              and legally required audit records.
            </p>
            <button
              type="button"
              onClick={() => setDeletionStage("confirm")}
              className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] border-2 transition-colors hover:bg-[var(--brand-rust)] hover:border-[var(--brand-rust)] hover:text-[var(--brand-cream)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ borderColor: "var(--brand-ink)", color: "var(--brand-ink)" }}
            >
              Request deletion →
            </button>
          </div>
        )}
      </section>

      {/* Corrections / withdrawal — mailto note */}
      <section className="p-8 md:p-10" style={{ background: "var(--brand-paper-2)" }}>
        <div
          className="text-[11px] font-bold uppercase tracking-[0.22em] mb-4 flex items-center gap-3"
          style={{ color: "var(--brand-gray)" }}
        >
          <span aria-hidden className="inline-block w-8 h-[2px]" style={{ background: "var(--brand-gray)" }} />
          Corrections &amp; consent withdrawal
        </div>
        <p className="text-base leading-relaxed mb-5" style={{ color: "var(--brand-gray)" }}>
          If something on your application is wrong, or you&apos;d like to withdraw
          consent for research, community, or beta participation, write to us from
          the email address on your application and we&apos;ll sort it within 30 days.
        </p>
        <a
          href="mailto:hello@accqui.com?subject=Data%20correction%20%2F%20consent%20withdrawal"
          className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] border-2 transition-colors hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ borderColor: "var(--brand-gray)", color: "var(--brand-gray)" }}
        >
          Write to hello@accqui.com →
        </a>
      </section>
    </div>
  );
}
