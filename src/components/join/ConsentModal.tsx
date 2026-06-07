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
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 50,
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        padding: "1rem",
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close"
        onClick={onCancel}
        style={{
          position: "absolute",
          inset: 0,
          background: "rgba(17,17,17,0.55)",
          border: "none",
          cursor: "pointer",
        }}
      />

      <div
        className="play-card"
        style={{
          position: "relative",
          width: "100%",
          maxWidth: "32rem",
          background: "var(--card)",
          borderRadius: "22px",
          padding: "clamp(24px, 5vw, 40px)",
          color: "var(--ink)",
        }}
      >
        <p className="play-badge play-badge--blue" style={{ marginBottom: "0.75rem" }}>
          Voice input
        </p>
        <h2
          id={titleId}
          style={{
            fontSize: "clamp(28px, 5vw, 40px)",
            lineHeight: 1.05,
            fontWeight: 800,
            letterSpacing: "-0.03em",
            color: "var(--ink)",
            margin: "0 0 0.75rem",
          }}
        >
          {title}
        </h2>
        <div
          style={{
            fontSize: "16px",
            lineHeight: 1.6,
            color: "var(--muted)",
            marginBottom: "1.5rem",
          }}
        >
          {body}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "1.5rem" }}>
          {checkboxes.map((c) => (
            <label key={c.id} className="play-checkbox">
              <input
                type="checkbox"
                checked={checked[c.id] ?? false}
                onChange={(e) =>
                  setChecked((prev) => ({ ...prev, [c.id]: e.target.checked }))
                }
              />
              <span className="play-checkbox__label">
                {c.label}
                {c.required && (
                  <span className="play-field__required" aria-hidden="true">
                    *
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
          <button
            type="button"
            onClick={onCancel}
            className="play-btn play-btn-ghost"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={!allRequiredTicked}
            onClick={() => onConfirm(checked)}
            className="play-btn play-btn-primary"
            style={!allRequiredTicked ? { opacity: 0.4, cursor: "not-allowed" } : undefined}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
