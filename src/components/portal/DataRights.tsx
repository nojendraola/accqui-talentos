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
    timeZone: "Europe/London",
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
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", marginBottom: "8px" }}>

      {/* Download */}
      <div className="play-card">
        <div className="play-prose__eyebrow">Download my data</div>
        <p style={{ fontSize: "16px", lineHeight: 1.6, color: "var(--muted)", marginBottom: "20px" }}>
          This produces a JSON file of everything we hold: your application, answers,
          research responses, and a list of any files you uploaded. File bytes are not
          included. Write to{" "}
          <a
            href="mailto:hello@accqui.com"
            style={{ color: "var(--blue)", textDecoration: "underline", textUnderlineOffset: "3px" }}
          >
            hello@accqui.com
          </a>{" "}
          if you&apos;d like copies of specific files.
        </p>

        {exportRequestedAt && !exportDone && (
          <p
            className="play-saveindicator play-saveindicator--idle"
            style={{ marginBottom: "16px", display: "block", fontSize: "13px", fontWeight: 400, textTransform: "none", letterSpacing: 0, color: "var(--muted)" }}
          >
            You last downloaded your data on {formatDate(exportRequestedAt)}.
          </p>
        )}

        <div aria-live="polite">
          {exportDone ? (
            <span className="play-saveindicator play-saveindicator--saved">
              <span className="play-saveindicator__dot" aria-hidden />
              Your file has downloaded. Keep it somewhere safe: it contains personal
              information. You can download again at any time.
            </span>
          ) : (
            <button
              type="button"
              onClick={handleDownload}
              disabled={isExporting}
              aria-busy={isExporting}
              className="play-portal__btn play-portal__btn--primary"
            >
              {isExporting ? "Gathering your data…" : "Download my data →"}
            </button>
          )}
        </div>

        {exportError && (
          <p
            role="alert"
            aria-live="polite"
            className="play-saveindicator play-saveindicator--error"
            style={{ marginTop: "14px", display: "flex", fontWeight: 500, textTransform: "none", letterSpacing: 0, fontSize: "14px" }}
          >
            <span className="play-saveindicator__dot" aria-hidden style={{ flexShrink: 0, marginTop: "5px" }} />
            {exportError}
          </p>
        )}
      </div>

      {/* Deletion */}
      <div className="play-card play-card--muted">
        <div className="play-prose__eyebrow">Request deletion</div>

        {deletionStage === "done" ? (
          <div aria-live="polite">
            <p style={{ fontSize: "16px", lineHeight: 1.6, color: "var(--ink)", marginBottom: "10px" }}>
              Your deletion request has been received.
            </p>
            <p style={{ fontSize: "14px", lineHeight: 1.55, color: "var(--muted)" }}>
              We&apos;ll remove your data within 30 days, as required by UK GDPR. You&apos;ll
              receive a confirmation email once it&apos;s done. If you have any questions
              in the meantime, write to{" "}
              <a
                href="mailto:hello@accqui.com"
                style={{ color: "var(--blue)", textDecoration: "underline", textUnderlineOffset: "3px" }}
              >
                hello@accqui.com
              </a>
              .
              {deletionRequestedAt && (
                <span style={{ display: "block", marginTop: "8px", color: "var(--muted)" }}>
                  Originally requested on {formatDate(deletionRequestedAt)}.
                </span>
              )}
            </p>
          </div>
        ) : deletionStage === "confirm" ? (
          <div>
            <p style={{ fontSize: "16px", lineHeight: 1.6, color: "var(--ink)", marginBottom: "20px" }}>
              Are you sure? We&apos;ll queue your data for deletion within 30 days. This
              includes your application, answers, uploaded files, and research
              responses. We may retain anonymised analytics and audit logs as
              required by law.
            </p>
            <div className="play-portal__actions">
              <button
                type="button"
                onClick={handleDeletionConfirm}
                disabled={isDeleting}
                aria-busy={isDeleting}
                className="play-portal__btn play-portal__btn--primary"
              >
                {isDeleting ? "Sending request…" : "Yes, request deletion →"}
              </button>
              <button
                type="button"
                onClick={() => setDeletionStage("idle")}
                disabled={isDeleting}
                className="play-portal__btn"
              >
                Cancel
              </button>
            </div>
            {deletionError && (
              <p
                role="alert"
                aria-live="polite"
                className="play-saveindicator play-saveindicator--error"
                style={{ marginTop: "14px", display: "flex", fontWeight: 500, textTransform: "none", letterSpacing: 0, fontSize: "14px" }}
              >
                <span className="play-saveindicator__dot" aria-hidden style={{ flexShrink: 0, marginTop: "5px" }} />
                {deletionError}
              </p>
            )}
          </div>
        ) : (
          <div>
            <p style={{ fontSize: "16px", lineHeight: 1.6, color: "var(--muted)", marginBottom: "20px" }}>
              Under UK GDPR you have the right to have your personal data removed.
              Requesting deletion here flags your account. We action it within 30
              days and send you a confirmation. We may retain anonymised analytics
              and legally required audit records.
            </p>
            <button
              type="button"
              onClick={() => setDeletionStage("confirm")}
              className="play-portal__btn"
            >
              Request deletion →
            </button>
          </div>
        )}
      </div>

      {/* Corrections / withdrawal — mailto note */}
      <div className="play-card">
        <div className="play-prose__eyebrow">Corrections &amp; consent withdrawal</div>
        <p style={{ fontSize: "16px", lineHeight: 1.6, color: "var(--muted)", marginBottom: "20px" }}>
          If something on your application is wrong, or you&apos;d like to withdraw
          consent for research, community, or beta participation, write to us from
          the email address on your application and we&apos;ll sort it within 30 days.
        </p>
        <a
          href="mailto:hello@accqui.com?subject=Data%20correction%20%2F%20consent%20withdrawal"
          className="play-portal__btn"
        >
          Write to hello@accqui.com →
        </a>
      </div>

    </div>
  );
}
