"use client";

// The founder's working layer for a single story row.
//
// This island NEVER edits the renter's words — the story text stays read-only
// testimony, rendered by the Server Component. Everything here writes only the
// founder's private operational fields: theme tags, a working note, the
// "insight candidate" flag, "mark replied" (a one-time receipt), and archive.
//
// Each control owns its own optimistic state and surfaces failure honestly:
// on a server-action error it reverts and shows the message rather than
// pretending the change stuck. router.refresh() then re-syncs from the server.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  archiveStory,
  markStoryReplied,
  setStoryFounderNote,
  setStoryThemes,
  toggleStoryInsightCandidate,
  unarchiveStory,
} from "@/app/admin/stories/actions";

// A small set of suggested chips. Free-text additions are allowed alongside
// these — the list is a starting point, not a closed vocabulary.
const SUGGESTED_THEMES = [
  "Deposits",
  "Repairs",
  "Communication",
  "Viewings",
  "Referencing",
  "Fees",
] as const;

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

interface StoryOpsControlsProps {
  storyId: string;
  hasEmail: boolean;
  repliedAt: string | null;
  archivedAt: string | null;
  initialThemes: string[];
  initialNote: string;
  initialInsightCandidate: boolean;
}

export function StoryOpsControls({
  storyId,
  hasEmail,
  repliedAt,
  archivedAt,
  initialThemes,
  initialNote,
  initialInsightCandidate,
}: StoryOpsControlsProps) {
  const router = useRouter();

  // ── Themes ──────────────────────────────────────────────────────────────
  const [themes, setThemes] = useState<string[]>(initialThemes);
  const [draftTheme, setDraftTheme] = useState("");
  const [themeError, setThemeError] = useState<string | null>(null);
  const [themePending, startThemeTransition] = useTransition();

  function commitThemes(next: string[], previous: string[]) {
    setThemeError(null);
    setThemes(next);
    startThemeTransition(async () => {
      try {
        const res = await setStoryThemes(storyId, next);
        // Trust the server's normalised set (de-duped, trimmed, capped).
        setThemes(res.themes);
        router.refresh();
      } catch (err) {
        setThemes(previous);
        setThemeError(
          err instanceof Error ? err.message : "Couldn't save the tags.",
        );
      }
    });
  }

  function addTheme(value: string) {
    const t = value.trim();
    if (!t) return;
    // Case-insensitive de-dupe in the UI; the server enforces it too.
    if (themes.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    commitThemes([...themes, t], themes);
  }

  function removeTheme(value: string) {
    commitThemes(
      themes.filter((x) => x !== value),
      themes,
    );
  }

  function onAddDraft(e: React.FormEvent) {
    e.preventDefault();
    addTheme(draftTheme);
    setDraftTheme("");
  }

  const unusedSuggestions = SUGGESTED_THEMES.filter(
    (s) => !themes.some((t) => t.toLowerCase() === s.toLowerCase()),
  );

  // ── Founder note ──────────────────────────────────────────────────────────
  const [note, setNote] = useState(initialNote);
  const [savedNote, setSavedNote] = useState(initialNote);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [notePending, startNoteTransition] = useTransition();
  const noteDirty = note !== savedNote;

  function saveNote() {
    setNoteError(null);
    startNoteTransition(async () => {
      try {
        const res = await setStoryFounderNote(storyId, note);
        setSavedNote(note);
        setSavedAt(res.savedAt);
        router.refresh();
      } catch (err) {
        setNoteError(
          err instanceof Error ? err.message : "Couldn't save the note.",
        );
      }
    });
  }

  // ── Insight candidate ─────────────────────────────────────────────────────
  const [insight, setInsight] = useState(initialInsightCandidate);
  const [insightError, setInsightError] = useState<string | null>(null);
  const [insightPending, startInsightTransition] = useTransition();

  function toggleInsight() {
    const next = !insight;
    setInsight(next);
    setInsightError(null);
    startInsightTransition(async () => {
      try {
        await toggleStoryInsightCandidate(storyId, next);
        router.refresh();
      } catch (err) {
        setInsight(!next);
        setInsightError(
          err instanceof Error ? err.message : "Couldn't update the flag.",
        );
      }
    });
  }

  // ── Replied / Archive ─────────────────────────────────────────────────────
  const [replied, setReplied] = useState<string | null>(repliedAt);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionPending, startActionTransition] = useTransition();

  function markReplied() {
    setActionError(null);
    startActionTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("storyId", storyId);
        await markStoryReplied(fd);
        setReplied(new Date().toISOString());
        router.refresh();
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : "Couldn't mark as replied.",
        );
      }
    });
  }

  function onArchiveToggle() {
    setActionError(null);
    startActionTransition(async () => {
      try {
        if (archivedAt) {
          await unarchiveStory(storyId);
        } else {
          await archiveStory(storyId);
        }
        router.refresh();
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : "Couldn't update archive state.",
        );
      }
    });
  }

  const chipBase =
    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset transition-colors";

  return (
    <div className="mt-4 space-y-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--brand-cream-admin)]/40 p-4">
      <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--brand-gray-admin)]">
        Founder working notes — private, never shown to the writer
      </p>

      {/* Theme tags */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-[var(--brand-navy)]">Themes</p>
        <div
          className={`flex flex-wrap items-center gap-2 ${themePending ? "opacity-60" : ""}`}
        >
          {themes.map((theme) => (
            <span
              key={theme}
              className={`${chipBase} bg-[var(--brand-gold)]/15 text-[var(--brand-navy)] ring-[var(--brand-gold)]/40`}
            >
              {theme}
              <button
                type="button"
                onClick={() => removeTheme(theme)}
                disabled={themePending}
                aria-label={`Remove ${theme}`}
                className="cursor-pointer rounded-full leading-none text-[var(--brand-navy)]/60 hover:text-[var(--brand-navy)] disabled:cursor-not-allowed"
              >
                ×
              </button>
            </span>
          ))}
          {themes.length === 0 && (
            <span className="text-xs text-[var(--brand-gray-admin)]">
              No themes tagged yet.
            </span>
          )}
        </div>

        {/* Suggested chips not already applied */}
        {unusedSuggestions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {unusedSuggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => addTheme(s)}
                disabled={themePending}
                className={`${chipBase} cursor-pointer border-dashed bg-white text-[var(--brand-gray-admin)] ring-[var(--border)] hover:text-[var(--brand-navy)] hover:ring-[var(--brand-navy)]/40 disabled:cursor-not-allowed`}
              >
                + {s}
              </button>
            ))}
          </div>
        )}

        {/* Free-text add */}
        <form onSubmit={onAddDraft} className="flex items-center gap-2">
          <input
            type="text"
            value={draftTheme}
            onChange={(e) => setDraftTheme(e.target.value)}
            placeholder="Add a theme…"
            disabled={themePending}
            className="w-40 rounded-[var(--radius-sm)] border border-[var(--border)] bg-white px-2.5 py-1 text-xs text-[var(--brand-ink-admin)] placeholder:text-[var(--brand-gray-admin)]/70 focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={themePending || !draftTheme.trim()}
            className="cursor-pointer rounded-[var(--radius-sm)] border border-[var(--border)] bg-white px-2.5 py-1 text-xs font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]/40 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Add
          </button>
        </form>
        {themeError && (
          <p role="alert" className="text-xs text-[#8A2C2C]">
            {themeError}
          </p>
        )}
      </div>

      {/* Founder note */}
      <div className="space-y-2">
        <label
          htmlFor={`note-${storyId}`}
          className="block text-xs font-medium text-[var(--brand-navy)]"
        >
          Note
        </label>
        <textarea
          id={`note-${storyId}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          placeholder="A private working note on this story — what to follow up, where it might fit."
          className="w-full resize-y rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm leading-relaxed text-[var(--brand-ink-admin)] placeholder:text-[var(--brand-gray-admin)]/70 focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40"
        />
        <div className="flex items-center justify-between gap-3">
          <p aria-live="polite" className="text-xs text-[var(--brand-gray-admin)]">
            {notePending
              ? "Saving…"
              : noteError
                ? null
                : savedAt
                  ? `Saved ${timeFmt.format(new Date(savedAt))}`
                  : noteDirty
                    ? "Unsaved changes"
                    : null}
            {noteError && <span className="text-[#8A2C2C]">{noteError}</span>}
          </p>
          <button
            type="button"
            onClick={saveNote}
            disabled={notePending || !noteDirty}
            className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-3.5 py-1.5 text-xs font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {notePending ? "Saving…" : "Save note"}
          </button>
        </div>
      </div>

      {/* Insight toggle + queue actions */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--border)] pt-3">
        <button
          type="button"
          role="switch"
          aria-checked={insight}
          onClick={toggleInsight}
          disabled={insightPending}
          className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--brand-navy)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <span
            aria-hidden
            className={[
              "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border-2 border-transparent transition-colors",
              insight
                ? "bg-[var(--brand-navy)]"
                : "bg-[var(--brand-gray-admin)]/30",
            ].join(" ")}
          >
            <span
              className={[
                "pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
                insight ? "translate-x-4" : "translate-x-0",
              ].join(" ")}
            />
          </span>
          Insight candidate
        </button>
        {insightError && (
          <span role="alert" className="text-xs text-[#8A2C2C]">
            {insightError}
          </span>
        )}

        {/* Mark replied — only when there's an email to reply to. */}
        {hasEmail &&
          (replied ? (
            <span className="text-xs text-[var(--brand-gray-admin)]">
              Replied{" "}
              <time dateTime={replied}>
                {timeFmt.format(new Date(replied))}
              </time>
            </span>
          ) : (
            <button
              type="button"
              onClick={markReplied}
              disabled={actionPending}
              className="cursor-pointer rounded-full border border-[var(--border)] bg-white px-3 py-1 text-xs font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]/40 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Mark replied
            </button>
          ))}

        <button
          type="button"
          onClick={onArchiveToggle}
          disabled={actionPending}
          className="cursor-pointer rounded-full border border-[var(--border)] bg-white px-3 py-1 text-xs font-medium text-[var(--brand-gray-admin)] hover:border-[var(--brand-navy)]/40 hover:text-[var(--brand-navy)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {archivedAt ? "Restore to queue" : "Archive"}
        </button>

        {actionError && (
          <span role="alert" className="text-xs text-[#8A2C2C]">
            {actionError}
          </span>
        )}
      </div>
    </div>
  );
}
