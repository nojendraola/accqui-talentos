"use client";

// TranscriptInput — lets admins paste or upload a transcript, save it, and
// trigger AI summarisation. Pre-filled from the interview's stored
// transcript_text. All state driven from event handlers, never from effects
// (react-hooks/set-state-in-effect is strict).

import { useState, useTransition, useRef } from "react";
import { useRouter } from "next/navigation";

const inputClass =
  "w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] shadow-sm transition-colors focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40 disabled:opacity-60";

const labelClass =
  "mb-1 block text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]";

type MessageState = { kind: "ok" | "error" | "info"; text: string } | null;

interface TranscriptInputProps {
  interviewId: string;
  initialTranscript: string | null;
}

export function TranscriptInput({
  interviewId,
  initialTranscript,
}: TranscriptInputProps) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);

  const [transcript, setTranscript] = useState<string>(
    initialTranscript ?? "",
  );
  const [saveMessage, setSaveMessage] = useState<MessageState>(null);
  const [summaryMessage, setSummaryMessage] = useState<MessageState>(null);
  const [notionUrl, setNotionUrl] = useState<string>("");

  const [isSaving, startSaveTransition] = useTransition();
  const [isSummarising, startSummaryTransition] = useTransition();
  const [isUploading, startUploadTransition] = useTransition();
  const [isImporting, startImportTransition] = useTransition();

  // ── Save pasted transcript ───────────────────────────────────────────────

  function handleSaveTranscript() {
    if (!transcript.trim()) {
      setSaveMessage({ kind: "error", text: "Transcript is empty." });
      return;
    }
    setSaveMessage(null);
    startSaveTransition(async () => {
      try {
        const res = await fetch(
          `/api/admin/interviews/${interviewId}/save-transcript`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ transcript }),
          },
        );
        if (!res.ok) {
          const body = await res.json().catch(() => ({ error: "Unknown error." }));
          setSaveMessage({
            kind: "error",
            text: (body as { error?: string }).error ?? `Save failed (${res.status}).`,
          });
          return;
        }
        const data = (await res.json()) as { ok: boolean; wordCount?: number };
        setSaveMessage({
          kind: "ok",
          text: data.wordCount
            ? `Saved — ${data.wordCount.toLocaleString()} words.`
            : "Transcript saved.",
        });
        router.refresh();
      } catch {
        setSaveMessage({ kind: "error", text: "Could not reach the server." });
      }
    });
  }

  // ── Upload transcript file ────────────────────────────────────────────────

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setSaveMessage(null);
    startUploadTransition(async () => {
      try {
        const formData = new FormData();
        formData.append("file", file);
        const res = await fetch(
          `/api/admin/interviews/${interviewId}/upload-transcript`,
          { method: "POST", body: formData },
        );
        if (res.status === 415) {
          setSaveMessage({
            kind: "error",
            text: "Unsupported file type. Please upload a .txt file.",
          });
          return;
        }
        if (!res.ok) {
          const body = await res.json().catch(() => ({ error: "Unknown error." }));
          setSaveMessage({
            kind: "error",
            text: (body as { error?: string }).error ?? `Upload failed (${res.status}).`,
          });
          return;
        }
        const data = (await res.json()) as { ok: boolean; wordCount?: number };
        setSaveMessage({
          kind: "ok",
          text: data.wordCount
            ? `Uploaded — ${data.wordCount.toLocaleString()} words.`
            : "File uploaded.",
        });
        // Reset the file input so the same file can be re-selected.
        if (fileRef.current) fileRef.current.value = "";
        router.refresh();
      } catch {
        setSaveMessage({ kind: "error", text: "Could not reach the server." });
      }
    });
  }

  // ── Import from Notion (AI Meeting Notes) ────────────────────────────────

  function handleImportNotion() {
    if (!notionUrl.trim()) {
      setSaveMessage({ kind: "error", text: "Paste a Notion page link first." });
      return;
    }
    setSaveMessage(null);
    startImportTransition(async () => {
      try {
        const res = await fetch(
          `/api/admin/interviews/${interviewId}/import-notion`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ notionUrl }),
          },
        );
        if (res.status === 503) {
          setSaveMessage({
            kind: "info",
            text: "Notion import isn't configured yet (no NOTION_API_KEY).",
          });
          return;
        }
        if (!res.ok) {
          const body = await res.json().catch(() => ({ error: "Unknown error." }));
          setSaveMessage({
            kind: "error",
            text: (body as { error?: string }).error ?? `Import failed (${res.status}).`,
          });
          return;
        }
        const data = (await res.json()) as {
          ok: boolean;
          wordCount?: number;
          text?: string;
        };
        if (typeof data.text === "string") setTranscript(data.text);
        setSaveMessage({
          kind: "ok",
          text: data.wordCount
            ? `Imported ${data.wordCount.toLocaleString()} words from Notion.`
            : "Imported from Notion.",
        });
        router.refresh();
      } catch {
        setSaveMessage({ kind: "error", text: "Could not reach the server." });
      }
    });
  }

  // ── Generate AI summary ──────────────────────────────────────────────────

  function handleGenerateSummary() {
    setSummaryMessage(null);
    startSummaryTransition(async () => {
      try {
        const res = await fetch(
          `/api/admin/interviews/${interviewId}/generate-summary`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          },
        );
        if (res.status === 503) {
          setSummaryMessage({
            kind: "info",
            text: "AI summary isn't configured yet.",
          });
          return;
        }
        if (!res.ok) {
          const body = await res.json().catch(() => ({ error: "Unknown error." }));
          setSummaryMessage({
            kind: "error",
            text:
              (body as { error?: string }).error ??
              `Summary failed (${res.status}).`,
          });
          return;
        }
        setSummaryMessage({ kind: "ok", text: "AI summary generated." });
        router.refresh();
      } catch {
        setSummaryMessage({
          kind: "error",
          text: "Could not reach the server.",
        });
      }
    });
  }

  const anyBusy = isSaving || isUploading || isSummarising || isImporting;

  return (
    <div className="space-y-4">
      {/* Consent reminder */}
      <p className="rounded-[var(--radius-md)] bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800 ring-1 ring-inset ring-amber-200">
        Only upload transcripts for candidates who consented to interview
        recording or transcription.
      </p>

      {/* Textarea */}
      <div>
        <label htmlFor="transcript-textarea" className={labelClass}>
          Transcript text
        </label>
        <textarea
          id="transcript-textarea"
          rows={12}
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          disabled={anyBusy}
          placeholder="Paste the interview transcript here…"
          className={`${inputClass} resize-y font-mono text-xs leading-relaxed placeholder:font-sans placeholder:text-[var(--brand-gray-admin)]/70`}
        />
      </div>

      {/* File upload */}
      <div>
        <label htmlFor="transcript-file" className={labelClass}>
          Or upload a .txt file
        </label>
        <input
          id="transcript-file"
          ref={fileRef}
          type="file"
          accept=".txt,text/plain"
          disabled={anyBusy}
          onChange={handleFileUpload}
          className="block w-full text-sm text-[var(--brand-gray-admin)] file:mr-3 file:rounded-[var(--radius-md)] file:border file:border-[var(--brand-gold)]/60 file:bg-[var(--brand-gold)]/10 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[var(--brand-navy)] file:transition-colors hover:file:bg-[var(--brand-gold)]/20 disabled:opacity-60"
        />
      </div>

      {/* Import from Notion (AI Meeting Notes) */}
      <div>
        <label htmlFor="notion-url" className={labelClass}>
          Or import from a Notion meeting-notes page
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="notion-url"
            type="url"
            value={notionUrl}
            onChange={(e) => setNotionUrl(e.target.value)}
            disabled={anyBusy}
            placeholder="https://www.notion.so/…"
            className={`${inputClass} min-w-[16rem] flex-1`}
          />
          <button
            type="button"
            onClick={handleImportNotion}
            disabled={anyBusy || !notionUrl.trim()}
            className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-gold)]/60 bg-[var(--brand-gold)]/10 px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-gold)]/20 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isImporting ? "Importing…" : "Import from Notion"}
          </button>
        </div>
        <p className="mt-1 text-xs text-[var(--brand-gray-admin)]">
          Share the meeting page with the Accqui Notion integration first.
        </p>
      </div>

      {/* Save + AI buttons */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleSaveTranscript}
          disabled={anyBusy || !transcript.trim()}
          className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-gold)]/60 bg-[var(--brand-gold)]/10 px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-gold)]/20 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSaving || isUploading ? "Saving…" : "Save transcript"}
        </button>

        <button
          type="button"
          onClick={handleGenerateSummary}
          disabled={anyBusy || !transcript.trim()}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {isSummarising ? "Generating…" : "Generate AI summary"}
        </button>
      </div>

      {/* Save / upload feedback */}
      {saveMessage && (
        <p
          aria-live="polite"
          role="status"
          className={
            saveMessage.kind === "error"
              ? "text-xs text-[#8A2C2C]"
              : saveMessage.kind === "ok"
                ? "text-xs text-[var(--brand-gold)]"
                : "text-xs text-[var(--brand-gray-admin)]"
          }
        >
          {saveMessage.text}
        </p>
      )}

      {/* Summary feedback */}
      {summaryMessage && (
        <p
          aria-live="polite"
          role="status"
          className={
            summaryMessage.kind === "error"
              ? "text-xs text-[#8A2C2C]"
              : summaryMessage.kind === "ok"
                ? "text-xs text-[var(--brand-gold)]"
                : "text-xs text-[var(--brand-gray-admin)]"
          }
        >
          {summaryMessage.text}
        </p>
      )}
    </div>
  );
}
