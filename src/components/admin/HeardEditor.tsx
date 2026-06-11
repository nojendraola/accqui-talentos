"use client";

// Client surface for "What we heard" (Workstream B). Three exports:
//
//   NewEditionButton    — on /admin/heard; mints the next draft and navigates
//                         straight into its editor.
//   HeardEditor         — the five labelled section textareas + title / number /
//                         story_count, with Save draft, Publish / Unpublish, and
//                         the explicit Send-to-opt-ins action (published only).
//   CandidateStoryFiler — per-story control in the editor's candidate pool that
//                         files / unfiles a story under this edition.
//
// The server actions own all the rules (auth, validation, audit, email). This
// component only collects input and reflects the result. Nothing is fabricated
// or auto-generated here: every word in an edition is whatever the founder
// typed, and Send is never automatic — it's a deliberate button behind a
// confirm.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  createEdition,
  saveEdition,
  publishEdition,
  unpublishEdition,
  sendEditionToOptIns,
  setEditionForStory,
  type EditionFields,
} from "@/app/admin/heard/actions";

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

type Status =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "ok"; message: string }
  | { kind: "error"; message: string };

// ─── New edition ─────────────────────────────────────────────────────────────

export function NewEditionButton() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onClick() {
    setError(null);
    startTransition(async () => {
      const r = await createEdition();
      if (r.ok && r.id) {
        router.push(`/admin/heard/${r.id}`);
      } else {
        setError(r.message);
      }
    });
  }

  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
      >
        {pending ? "Creating…" : "New edition"}
      </button>
      {error && <p className="text-xs text-[#8A2C2C]">{error}</p>}
    </div>
  );
}

// ─── Section field ───────────────────────────────────────────────────────────

function Section({
  id,
  label,
  help,
  value,
  onChange,
  rows = 5,
}: {
  id: string;
  label: string;
  help: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
}) {
  return (
    <div className="space-y-2">
      <label
        htmlFor={id}
        className="block text-sm font-semibold text-[var(--brand-navy)]"
      >
        {label}
      </label>
      <p className="text-xs text-[var(--brand-gray-admin)]">{help}</p>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        className="w-full resize-y rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2.5 text-sm leading-relaxed text-[var(--brand-ink-admin)] shadow-sm transition-colors placeholder:text-[var(--brand-gray-admin)]/70 focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40"
      />
    </div>
  );
}

// ─── Editor ──────────────────────────────────────────────────────────────────

export function HeardEditor({
  id,
  number,
  status,
  publishedAt,
  optInCount,
  initial,
}: {
  id: string;
  number: number;
  status: string;
  publishedAt: string | null;
  optInCount: number | null;
  initial: EditionFields;
}) {
  const router = useRouter();
  const [fields, setFields] = useState<EditionFields>(initial);
  const [saveStatus, setSaveStatus] = useState<Status>({ kind: "idle" });
  const [publishStatus, setPublishStatus] = useState<Status>({ kind: "idle" });
  const [sendStatus, setSendStatus] = useState<Status>({ kind: "idle" });
  const [confirmingSend, setConfirmingSend] = useState(false);
  const [, startTransition] = useTransition();

  const published = status === "published";

  function set<K extends keyof EditionFields>(key: K, value: EditionFields[K]) {
    setFields((f) => ({ ...f, [key]: value }));
  }

  function onSave() {
    setSaveStatus({ kind: "busy" });
    startTransition(async () => {
      const r = await saveEdition(id, fields);
      setSaveStatus(
        r.ok
          ? { kind: "ok", message: r.message }
          : { kind: "error", message: r.message },
      );
      if (r.ok) router.refresh();
    });
  }

  function onPublishToggle() {
    setPublishStatus({ kind: "busy" });
    startTransition(async () => {
      const r = published
        ? await unpublishEdition(id)
        : await publishEdition(id);
      setPublishStatus(
        r.ok
          ? { kind: "ok", message: r.message }
          : { kind: "error", message: r.message },
      );
      if (r.ok) router.refresh();
    });
  }

  function onSend() {
    setConfirmingSend(false);
    setSendStatus({ kind: "busy" });
    startTransition(async () => {
      const r = await sendEditionToOptIns(id);
      setSendStatus(
        r.ok
          ? { kind: "ok", message: r.message }
          : { kind: "error", message: r.message },
      );
      if (r.ok) router.refresh();
    });
  }

  const audienceLabel = optInCount == null ? "—" : String(optInCount);

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
          Edition no. {number}
          {published && publishedAt
            ? ` · published ${dateFmt.format(new Date(publishedAt))}`
            : " · draft"}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          {fields.title || `Edition ${number}`}
        </h1>
      </header>

      {/* Meta: title, number (read-only — assigned at creation), honest count. */}
      <section className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <div className="space-y-2 sm:col-span-2">
          <label
            htmlFor="edition-title"
            className="block text-sm font-semibold text-[var(--brand-navy)]"
          >
            Title
          </label>
          <input
            id="edition-title"
            type="text"
            value={fields.title}
            onChange={(e) => set("title", e.target.value)}
            className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2.5 text-sm text-[var(--brand-ink-admin)] shadow-sm focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40"
          />
        </div>
        <div className="space-y-2">
          <label
            htmlFor="edition-count"
            className="block text-sm font-semibold text-[var(--brand-navy)]"
          >
            Story count
          </label>
          <input
            id="edition-count"
            type="number"
            min={0}
            step={1}
            value={fields.story_count ?? ""}
            onChange={(e) =>
              set(
                "story_count",
                e.target.value === "" ? null : Number(e.target.value),
              )
            }
            placeholder="—"
            className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2.5 text-sm text-[var(--brand-ink-admin)] shadow-sm focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40"
          />
          <p className="text-xs text-[var(--brand-gray-admin)]">
            The honest number of stories this is drawn from. Shown on the public
            page; leave blank to omit it.
          </p>
        </div>
      </section>

      {/* The five sections. */}
      <section className="space-y-6">
        <Section
          id="what-renters-told-us"
          label="What renters told us"
          help="The plain account of what people described. Required to publish."
          value={fields.what_renters_told_us}
          onChange={(v) => set("what_renters_told_us", v)}
          rows={6}
        />
        <Section
          id="what-surprised-us"
          label="What surprised us"
          help="What you didn't expect — the things that changed how you saw it."
          value={fields.what_surprised_us}
          onChange={(v) => set("what_surprised_us", v)}
        />
        <Section
          id="recurring-themes"
          label="Themes appearing repeatedly"
          help="Patterns that came up again and again. Patterns, never names."
          value={fields.recurring_themes}
          onChange={(v) => set("recurring_themes", v)}
        />
        <Section
          id="what-changed-thinking"
          label="What changed our thinking"
          help="How this is reshaping what you're building, honestly."
          value={fields.what_changed_thinking}
          onChange={(v) => set("what_changed_thinking", v)}
        />
        <Section
          id="what-next"
          label="What we're doing next"
          help="The concrete next step this points to. Required to publish."
          value={fields.what_next}
          onChange={(v) => set("what_next", v)}
        />
      </section>

      {/* Save */}
      <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-5">
        <p aria-live="polite" className="text-xs text-[var(--brand-gray-admin)]">
          {saveStatus.kind === "busy" && "Saving…"}
          {saveStatus.kind === "ok" && saveStatus.message}
          {saveStatus.kind === "error" && (
            <span className="text-[#8A2C2C]">{saveStatus.message}</span>
          )}
        </p>
        <button
          type="button"
          onClick={onSave}
          disabled={saveStatus.kind === "busy"}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {saveStatus.kind === "busy" ? "Saving…" : "Save draft"}
        </button>
      </div>

      {/* Publish / unpublish */}
      <section className="space-y-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
          {published ? "This edition is live" : "Publishing"}
        </h2>
        <p className="text-sm text-[var(--brand-gray-admin)]">
          {published
            ? "It's on the public /heard page. Unpublishing takes it back to a private draft — it disappears from /heard straight away."
            : "Publishing puts this edition on the public /heard page. You need at least “What renters told us” and “What we're doing next” written first. Save your changes before publishing — publish reads what's saved."}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onPublishToggle}
            disabled={publishStatus.kind === "busy"}
            className={`cursor-pointer rounded-[var(--radius-md)] px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 ${
              published
                ? "border border-[var(--border)] bg-white text-[var(--brand-navy)]"
                : "bg-[var(--brand-gold)] text-[var(--brand-navy)]"
            }`}
          >
            {publishStatus.kind === "busy"
              ? "Working…"
              : published
                ? "Unpublish (back to draft)"
                : "Publish"}
          </button>
          <p
            aria-live="polite"
            className="text-xs text-[var(--brand-gray-admin)]"
          >
            {publishStatus.kind === "ok" && publishStatus.message}
            {publishStatus.kind === "error" && (
              <span className="text-[#8A2C2C]">{publishStatus.message}</span>
            )}
          </p>
        </div>
      </section>

      {/* Send to opt-ins — only meaningful once published; explicit, confirmed. */}
      <section className="space-y-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
          Share with people who asked to hear
        </h2>
        <p className="text-sm text-[var(--brand-gray-admin)]">
          Storytellers who asked to hear what you learn can be emailed a link to
          this edition. This is never automatic — you choose when, and you can
          only send a published edition.
        </p>
        {!published ? (
          <p className="text-sm text-[var(--brand-gray-admin)]">
            Publish this edition first, then you can share it.
          </p>
        ) : confirmingSend ? (
          <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--brand-gold)]/40 bg-[var(--brand-gold)]/[0.06] p-4">
            <p className="text-sm text-[var(--brand-ink-admin)]">
              This will email {audienceLabel}{" "}
              {optInCount === 1 ? "person who" : "people who"} asked to hear what
              you learn.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onSend}
                disabled={sendStatus.kind === "busy"}
                className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {sendStatus.kind === "busy" ? "Queueing…" : "Yes, send it"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingSend(false)}
                disabled={sendStatus.kind === "busy"}
                className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]/40 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSendStatus({ kind: "idle" });
                setConfirmingSend(true);
              }}
              disabled={sendStatus.kind === "busy"}
              className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-navy)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Email this edition…
            </button>
            <p
              aria-live="polite"
              className="text-xs text-[var(--brand-gray-admin)]"
            >
              {sendStatus.kind === "busy" && "Queueing…"}
              {sendStatus.kind === "ok" && sendStatus.message}
              {sendStatus.kind === "error" && (
                <span className="text-[#8A2C2C]">{sendStatus.message}</span>
              )}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

// ─── Candidate story filer ───────────────────────────────────────────────────

export function CandidateStoryFiler({
  storyId,
  editionId,
  filedHere,
  filedElsewhere,
}: {
  storyId: string;
  editionId: string;
  filedHere: boolean;
  filedElsewhere: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();

  function file(target: string | null) {
    setStatus({ kind: "busy" });
    startTransition(async () => {
      const r = await setEditionForStory(storyId, target);
      setStatus(
        r.ok
          ? { kind: "ok", message: r.message }
          : { kind: "error", message: r.message },
      );
      if (r.ok) router.refresh();
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {filedHere ? (
        <button
          type="button"
          onClick={() => file(null)}
          disabled={status.kind === "busy"}
          className="cursor-pointer rounded-full border border-[var(--border)] bg-white px-3 py-1 text-xs font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]/40 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {status.kind === "busy" ? "Working…" : "Unfile from this edition"}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => file(editionId)}
          disabled={status.kind === "busy"}
          className="cursor-pointer rounded-full bg-[var(--brand-navy)] px-3 py-1 text-xs font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {status.kind === "busy"
            ? "Working…"
            : filedElsewhere
              ? "Move to this edition"
              : "File under this edition"}
        </button>
      )}
      <p aria-live="polite" className="text-xs text-[var(--brand-gray-admin)]">
        {status.kind === "error" && (
          <span className="text-[#8A2C2C]">{status.message}</span>
        )}
      </p>
    </div>
  );
}
