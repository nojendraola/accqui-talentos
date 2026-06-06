"use client";

// Shared field primitives for the application form, in the Mission style.
// Every step (2–6) composes these. Consistent prop API:
//   value: string, onChange: (next: string) => void, error?, helper?, required?
//
// For array answers (multi-select), use MultiSelectField which serialises
// to a JSON string via the readArray/writeArray helpers in types.ts.

import { readArray, writeArray } from "./types";
import type { SaveStatus } from "./types";

export function Field({
  label,
  helper,
  error,
  required,
  children,
}: {
  label: string;
  helper?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span
        className="block text-xs font-bold uppercase tracking-[0.16em] mb-2"
        style={{ color: "var(--brand-ink)" }}
      >
        {label}
        {required && (
          <span className="ml-1" style={{ color: "var(--brand-rust)" }}>
            *
          </span>
        )}
      </span>
      {children}
      {helper && !error && (
        <p className="mt-2 text-sm" style={{ color: "var(--brand-gray)" }}>
          {helper}
        </p>
      )}
      {error && (
        <p className="mt-2 text-sm font-medium" style={{ color: "var(--brand-rust)" }}>
          {error}
        </p>
      )}
    </label>
  );
}

const inputClass =
  "w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]";

export function TextInput({
  value,
  onChange,
  placeholder,
  type = "text",
  ...rest
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type">) {
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={inputClass}
      {...rest}
    />
  );
}

export function TextAreaField({
  value,
  onChange,
  placeholder,
  rows = 4,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
}) {
  return (
    <textarea
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      rows={rows}
      className={`${inputClass} resize-none`}
    />
  );
}

export function YesNoField({
  value,
  onChange,
}: {
  value: string; // "yes" | "no" | ""
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex gap-2">
      {(["yes", "no"] as const).map((opt) => {
        const selected = value === opt;
        return (
          <button
            key={opt}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(opt)}
            className={`px-8 py-3 text-sm font-bold uppercase tracking-[0.1em] border-2 transition-colors ${
              selected
                ? "bg-[var(--brand-ink)] text-[var(--brand-cream)] border-[var(--brand-ink)]"
                : "bg-transparent border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ochre)]/40"
            }`}
          >
            {opt}
          </button>
        );
      })}
    </div>
  );
}

export function SingleSelectField({
  value,
  onChange,
  choices,
}: {
  value: string;
  onChange: (v: string) => void;
  choices: { id: string; label: string }[];
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {choices.map((c) => {
        const selected = value === c.id;
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(c.id)}
            className={`px-4 py-2.5 text-sm font-medium border-2 transition-colors ${
              selected
                ? "bg-[var(--brand-ink)] text-[var(--brand-cream)] border-[var(--brand-ink)]"
                : "bg-transparent border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ochre)]/40"
            }`}
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

export function MultiSelectField({
  value,
  onChange,
  choices,
  max,
}: {
  value: string; // JSON-encoded array
  onChange: (v: string) => void; // emits JSON-encoded array
  choices: { id: string; label: string }[];
  max?: number;
}) {
  const selectedIds = new Set(readArray(value));

  function toggle(id: string) {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      if (max && next.size >= max) return;
      next.add(id);
    }
    onChange(writeArray(Array.from(next)));
  }

  return (
    <div className="flex flex-wrap gap-2">
      {choices.map((c) => {
        const selected = selectedIds.has(c.id);
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={selected}
            onClick={() => toggle(c.id)}
            className={`px-4 py-2.5 text-sm font-medium border-2 transition-colors ${
              selected
                ? "bg-[var(--brand-ink)] text-[var(--brand-cream)] border-[var(--brand-ink)]"
                : "bg-transparent border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ochre)]/40"
            }`}
          >
            {selected ? "✓ " : ""}
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

export function SaveIndicator({ status }: { status: SaveStatus }) {
  const map = {
    idle: { dot: "var(--brand-gray)", text: "Ready" },
    saving: { dot: "var(--brand-ochre)", text: "Saving…" },
    saved: { dot: "#2D7A3D", text: "Saved" },
    error: { dot: "var(--brand-rust)", text: "Save failed" },
  } as const;
  const s = map[status];
  return (
    <span
      className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em]"
      style={{ color: s.dot }}
    >
      <span className="w-2 h-2 rounded-full" style={{ background: s.dot }} />
      {s.text}
    </span>
  );
}

// Standard step shell: header + footer nav. Steps compose this so the
// chrome is identical across all of them.
export function StepShell({
  stepNumber,
  totalSteps,
  title,
  subtitle,
  saving,
  onBack,
  onNext,
  nextLabel = "Continue →",
  children,
  canGoBack = true,
}: {
  stepNumber: number;
  totalSteps: number;
  title: React.ReactNode;
  subtitle?: string;
  saving: SaveStatus;
  onBack: () => void;
  onNext: () => void;
  nextLabel?: string;
  canGoBack?: boolean;
  children: React.ReactNode;
}) {
  return (
    <form
      className="max-w-3xl mx-auto px-6 py-12 md:py-20 space-y-12"
      onSubmit={(e) => {
        e.preventDefault();
        onNext();
      }}
    >
      <header>
        <div className="flex items-center gap-3 mb-4">
          <span
            className="text-xs font-bold uppercase tracking-[0.22em]"
            style={{ color: "var(--brand-rust)" }}
          >
            Step {stepNumber} of {totalSteps}
          </span>
          <SaveIndicator status={saving} />
        </div>
        <h1
          className="text-5xl md:text-6xl leading-[0.95] tracking-tight mb-3"
          style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
        >
          {title}
        </h1>
        {subtitle && (
          <p className="text-lg" style={{ color: "var(--brand-gray)" }}>
            {subtitle}
          </p>
        )}
      </header>

      {children}

      <div className="flex items-center justify-between border-t-[3px] border-[var(--brand-ink)] pt-8">
        {canGoBack ? (
          <button
            type="button"
            onClick={onBack}
            className="px-6 py-4 text-xs font-bold uppercase tracking-[0.16em] border-2 border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)] transition-colors"
          >
            ← Back
          </button>
        ) : (
          <span />
        )}
        <button
          type="submit"
          className="px-8 py-4 text-xs font-bold uppercase tracking-[0.16em] bg-[var(--brand-ink)] text-[var(--brand-cream)] hover:bg-[var(--brand-rust)] transition-colors"
        >
          {nextLabel}
        </button>
      </div>
    </form>
  );
}
