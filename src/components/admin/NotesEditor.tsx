"use client";

// Founder notes editor. A textarea + save button calling the saveFounderNote
// server action. Shows the last-saved state. Notes are append-only (stored in
// audit_logs) — see src/app/admin/actions.ts.
import { useState, useTransition } from "react";
import { saveFounderNote } from "@/app/admin/actions";

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function NotesEditor({
  applicantId,
  initialNote,
  lastSavedAt,
}: {
  applicantId: string;
  initialNote: string;
  lastSavedAt: string | null;
}) {
  const [note, setNote] = useState(initialNote);
  const [savedNote, setSavedNote] = useState(initialNote);
  const [savedAt, setSavedAt] = useState<string | null>(lastSavedAt);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const dirty = note !== savedNote;

  function onSave() {
    setError(null);
    startTransition(async () => {
      try {
        const res = await saveFounderNote(applicantId, note);
        setSavedNote(note);
        setSavedAt(res.savedAt);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not save note");
      }
    });
  }

  return (
    <div className="space-y-3">
      <label
        htmlFor="founder-note"
        className="block text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]"
      >
        Founder notes
      </label>
      <textarea
        id="founder-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={5}
        placeholder="Private notes on this candidate. Only admins see these."
        className="w-full resize-y rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2.5 text-sm leading-relaxed text-[var(--brand-ink-admin)] shadow-sm transition-colors placeholder:text-[var(--brand-gray-admin)]/70 focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40"
      />
      <div className="flex items-center justify-between gap-3">
        <p aria-live="polite" className="text-xs text-[var(--brand-gray-admin)]">
          {pending
            ? "Saving…"
            : error
              ? null
              : savedAt
                ? `Last saved ${timeFmt.format(new Date(savedAt))}`
                : "Not saved yet"}
          {error && <span className="text-[#8A2C2C]">{error}</span>}
        </p>
        <button
          type="button"
          onClick={onSave}
          disabled={pending || !dirty}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {pending ? "Saving…" : "Save note"}
        </button>
      </div>
    </div>
  );
}
