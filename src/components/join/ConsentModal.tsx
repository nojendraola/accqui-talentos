"use client";

// Reusable consent modal (Mission style). Used for voice consent (spec 2.4),
// and reusable for any future consent step. State is driven entirely by event
// handlers — no setState inside effects (the lint rule is strict).

import { useId, useState } from "react";

export interface ConsentCheckboxSpec {
  id: string;
  label: string;
  /** If required, the confirm button stays disabled until it is ticked. */
  required?: boolean;
  defaultChecked?: boolean;
}

export function ConsentModal({
  open,
  title,
  body,
  checkboxes,
  confirmLabel = "Continue",
  cancelLabel = "Not now",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: React.ReactNode;
  checkboxes: ConsentCheckboxSpec[];
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: (checked: Record<string, boolean>) => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const [checked, setChecked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(checkboxes.map((c) => [c.id, c.defaultChecked ?? false])),
  );

  if (!open) return null;

  const allRequiredTicked = checkboxes
    .filter((c) => c.required)
    .every((c) => checked[c.id]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close"
        onClick={onCancel}
        className="absolute inset-0 bg-[var(--brand-ink)]/60"
      />

      <div
        className="relative w-full max-w-lg bg-[var(--brand-paper)] border-[3px] border-[var(--brand-ink)] p-6 sm:p-8"
        style={{ color: "var(--brand-ink)" }}
      >
        <p
          className="text-xs font-bold uppercase tracking-[0.18em] mb-3"
          style={{ color: "var(--brand-rust)" }}
        >
          Voice input
        </p>
        <h2
          id={titleId}
          className="text-3xl md:text-4xl leading-tight mb-3"
          style={{ fontFamily: "var(--font-dm-serif)" }}
        >
          {title}
        </h2>
        <div className="text-base leading-relaxed mb-6" style={{ color: "var(--brand-gray)" }}>
          {body}
        </div>

        <div className="space-y-3 mb-6">
          {checkboxes.map((c) => (
            <label key={c.id} className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={checked[c.id] ?? false}
                onChange={(e) =>
                  setChecked((prev) => ({ ...prev, [c.id]: e.target.checked }))
                }
                className="mt-1 h-5 w-5 accent-[var(--brand-rust)]"
              />
              <span className="text-sm leading-snug" style={{ color: "var(--brand-ink)" }}>
                {c.label}
                {c.required && (
                  <span className="ml-1" style={{ color: "var(--brand-rust)" }}>
                    *
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>

        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-5 py-3 text-xs font-bold uppercase tracking-[0.16em] border-2 border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)] transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={!allRequiredTicked}
            onClick={() => onConfirm(checked)}
            className="px-6 py-3 text-xs font-bold uppercase tracking-[0.16em] bg-[var(--brand-ink)] text-[var(--brand-cream)] hover:bg-[var(--brand-rust)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
