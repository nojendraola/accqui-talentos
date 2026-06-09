"use client";

// Shared field primitives for the application form — Play design system.
// Every Step (1–6) composes these. Public API is byte-identical to the
// previous Mission version (same component names, same props) so the Step
// components inherit the new look without changes.
//
// Render contract:
//   Field({ label, helper?, error?, required?, children })
//   TextInput({ value, onChange, placeholder?, type?, ...rest })
//   TextAreaField({ value, onChange, placeholder?, rows? })
//   YesNoField({ value, onChange })
//   SingleSelectField({ value, onChange, choices })
//   MultiSelectField({ value, onChange, choices, max? })
//   SaveIndicator({ status })
//   StepShell({ stepNumber, totalSteps, title, subtitle?, saving,
//               onBack, onNext, nextLabel?, canGoBack?, children })
//
// For array answers (multi-select), use MultiSelectField which serialises
// to a JSON string via the readArray/writeArray helpers in types.ts.

import { createContext, useContext, useEffect, useId } from "react";
import { readArray, writeArray } from "./types";
import type { SaveStatus } from "./types";

// Phase 5 audit fix (WCAG 4.1.2): inputs need aria-invalid="true" when their
// Field has an error. We propagate the error state through React Context so
// every input primitive (TextInput, TextAreaField, YesNoField, etc.) inside
// a Field can apply aria-invalid without each call site needing to thread
// the prop manually.
//
// Group 7 fix: context now also exposes the error-message id so that
// non-form-control widgets (e.g. role="group" YesNoField — for which
// aria-invalid is not a valid attribute per ARIA spec) can use
// aria-describedby instead.
//
// Group 8 fix (audit A7): context also exposes the label id so composite
// widgets (radiogroup, group) can use aria-labelledby. Wrapping a
// radiogroup in <label> implicitly associates the label with only the
// first focusable child — explicit aria-labelledby points the group as
// a whole at the same text.
interface FieldErrorMeta {
  hasError: boolean;
  /** id of the rendered .play-field__error element, when present. */
  errorId?: string;
  /** id of the .play-field__label span — for composite-widget aria-labelledby. */
  labelId?: string;
}
const FieldErrorContext = createContext<FieldErrorMeta>({ hasError: false });

/**
 * Hook for input primitives that ARE form controls (input, textarea) —
 * returns whether the surrounding Field has an error so the control can set
 * aria-invalid accordingly.
 */
export function useFieldError(): boolean {
  return useContext(FieldErrorContext).hasError;
}

/**
 * Hook for non-form-control widgets (role="group" composites etc.) where
 * aria-invalid isn't a valid attribute. Returns the error id to pass into
 * aria-describedby so the error is still announced when the widget is
 * focused.
 */
export function useFieldErrorId(): string | undefined {
  const { hasError, errorId } = useContext(FieldErrorContext);
  return hasError ? errorId : undefined;
}

/**
 * Hook for composite widgets (radiogroup, group) to read the parent
 * Field's label id, so they can declare aria-labelledby properly instead
 * of relying on the ambiguous implicit <label>-wraps-widget association.
 */
export function useFieldLabelId(): string | undefined {
  return useContext(FieldErrorContext).labelId;
}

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
  // Stable ids — only used when needed.
  const errorId = useId();
  const labelId = useId();
  return (
    <FieldErrorContext.Provider
      value={{
        hasError: !!error,
        errorId: error ? errorId : undefined,
        labelId,
      }}
    >
      <label className="play-field">
        <span id={labelId} className="play-field__label">
          {label}
          {required && (
            <span
              className="play-field__required"
              aria-label="required"
            >
              *
            </span>
          )}
        </span>
        {children}
        {helper && !error && <p className="play-field__helper">{helper}</p>}
        {error && (
          <p id={errorId} className="play-field__error" role="alert">
            {error}
          </p>
        )}
      </label>
    </FieldErrorContext.Provider>
  );
}

export function TextInput({
  value,
  onChange,
  placeholder,
  type = "text",
  className = "",
  ...rest
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  className?: string;
} & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "type" | "className"
>) {
  const invalid = useFieldError();
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-invalid={invalid || undefined}
      className={`play-input ${className}`.trim()}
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
  const invalid = useFieldError();
  return (
    <textarea
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      rows={rows}
      aria-invalid={invalid || undefined}
      className="play-textarea"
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
  // Group 7 fix (audit Q6/R3): role="group" + aria-invalid is not a valid
  // ARIA combination — aria-invalid is only defined on form controls and
  // certain widgets (textbox/searchbox/checkbox/radio/etc.), not on a
  // generic group. We drop aria-invalid and connect the error via
  // aria-describedby, which IS valid on any element and gives AT users
  // the same "this field has an error" announcement when focused.
  //
  // Group 8 fix (audit A7): explicit aria-labelledby to the Field's
  // label span — implicit <label>-wraps-group association was ambiguous
  // (browsers tend to associate the label with only the first focusable
  // child).
  const errorId = useFieldErrorId();
  const labelId = useFieldLabelId();
  return (
    <div
      className="play-chip-group"
      role="group"
      aria-labelledby={labelId}
      aria-describedby={errorId}
    >
      {(["yes", "no"] as const).map((opt) => {
        const selected = value === opt;
        return (
          <button
            key={opt}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(opt)}
            className="play-chip play-chip--yesno"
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
  // Phase 5 audit fix (WCAG 4.1.2): the previous markup mixed role="radio"
  // (which expects aria-checked) AND aria-pressed (which is a toggle-button
  // attribute). Screen readers couldn't reconcile the conflicting states.
  // Standardised on the radio pattern: role="radio" + aria-checked only,
  // and added keyboard arrow-key navigation that radio groups expect.
  //
  // Group 8 fix (audit A7): explicit aria-labelledby to the Field's label
  // span (implicit <label>-wraps-radiogroup is ambiguous). aria-describedby
  // points at the error message when one exists.
  const labelId = useFieldLabelId();
  const errorId = useFieldErrorId();
  return (
    <div
      className="play-chip-group"
      role="radiogroup"
      aria-labelledby={labelId}
      aria-describedby={errorId}
    >
      {choices.map((c) => {
        const selected = value === c.id;
        return (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={selected}
            // Only the selected radio is tab-stoppable; arrow keys move
            // between options. -1 for the non-selected ones; 0 for selected.
            // If nothing's selected, the first option is the tab stop.
            tabIndex={selected || (!value && c === choices[0]) ? 0 : -1}
            onClick={() => onChange(c.id)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const idx = choices.findIndex((x) => x.id === c.id);
              const last = choices.length - 1;
              const nextIdx =
                e.key === "ArrowRight" || e.key === "ArrowDown"
                  ? (idx === last ? 0 : idx + 1)
                  : (idx === 0 ? last : idx - 1);
              onChange(choices[nextIdx].id);
              // Move DOM focus to the newly-selected radio.
              const next = (e.currentTarget.parentElement as HTMLElement | null)?.children[nextIdx];
              (next as HTMLElement | undefined)?.focus();
            }}
            className="play-chip"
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
    <div className="play-chip-group" role="group">
      {choices.map((c) => {
        const selected = selectedIds.has(c.id);
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={selected}
            onClick={() => toggle(c.id)}
            className="play-chip"
          >
            {selected && (
              <span className="play-chip__tick" aria-hidden="true">
                ✓
              </span>
            )}
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

export function SaveIndicator({ status }: { status: SaveStatus }) {
  // Mono uppercase labels per Design Directives §5.2. Text content stays
  // lowercase here; the CSS rule `text-transform: uppercase` on
  // .play-saveindicator renders them as "READY", "SAVING…", "SAVED",
  // "SAVE FAILED" — matching the man-page chrome aesthetic.
  const TEXT: Record<SaveStatus, string> = {
    idle: "ready",
    saving: "saving…",
    saved: "saved",
    error: "save failed",
  };
  return (
    <span
      className={`play-saveindicator play-saveindicator--${status}`}
      aria-live="polite"
    >
      <span className="play-saveindicator__dot" aria-hidden="true" />
      {TEXT[status]}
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
  // Cmd+Enter (or Ctrl+Enter) advances the step
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        onNext();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onNext]);

  return (
    <form
      className="play-stepshell"
      aria-label={`Step ${stepNumber} of ${totalSteps}`}
      onSubmit={(e) => {
        e.preventDefault();
        onNext();
      }}
    >
      <header className="play-stepshell__header">
        {/* SaveIndicator lives in a corner — subtle, not next to "Step X of Y" */}
        <SaveIndicator status={saving} />
        <h1 className="play-stepshell__title">{title}</h1>
        {subtitle && <p className="play-stepshell__subtitle">{subtitle}</p>}
      </header>

      <div className="play-stepshell__body">{children}</div>

      <div className="play-stepshell__nav">
        {canGoBack ? (
          <button
            type="button"
            onClick={onBack}
            className="play-stepshell__back"
          >
            ← Back
          </button>
        ) : (
          <span />
        )}
        <span className="play-stepshell__next-wrap">
          <button type="submit" className="play-stepshell__next">
            {nextLabel}
          </button>
          <span className="play-stepshell__kbd-hint" aria-hidden="true">
            ↵
          </span>
        </span>
      </div>
    </form>
  );
}
