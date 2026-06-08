"use client";

// Reusable consent modal (Mission style). Used for voice consent (spec 2.4),
// and reusable for any future consent step. State is driven entirely by event
// handlers — no setState inside effects (the lint rule is strict).
//
// Phase 5 audit fix (WCAG 2.4.3 Focus Order): focus is moved into the dialog
// on open, trapped while open, and restored to the trigger on close. The
// backdrop dismiss button is moved to the END of the DOM so it's not the
// first tab stop.

import { useId, useState, useEffect, useRef } from "react";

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

  // Refs for focus management — Phase 5 audit fix.
  const cardRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<Element | null>(null);

  // On open: remember the trigger, focus the dialog, trap focus. On close:
  // restore focus to the trigger.
  useEffect(() => {
    if (!open) return;
    triggerRef.current = document.activeElement;
    const card = cardRef.current;
    if (!card) return;

    // Move focus into the dialog — first focusable element inside the card.
    const focusables = card.querySelectorAll<HTMLElement>(
      'input, button, [href], select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    (focusables[0] ?? card).focus();

    // Group 8 fix (audit A1): hide background content from AT virtual cursor.
    // role="dialog" + aria-modal="true" alone don't always prevent older
    // AT (NVDA + Firefox, JAWS in some modes) from arrowing INTO the
    // background DOM. The `inert` attribute makes a subtree fully
    // unfocusable and invisible to AT. We set it on every sibling of the
    // modal's outer root, then restore on close.
    //
    // Browser support: Safari 15.4+, Chrome 102+, Firefox 112+ (acceptable
    // per project's target browsers). Older browsers silently ignore the
    // attribute — modal still works, just without background isolation.
    const modalRoot = card.closest('[role="dialog"]') as HTMLElement | null;
    const inertedSiblings: HTMLElement[] = [];
    if (modalRoot?.parentElement) {
      for (const sibling of Array.from(modalRoot.parentElement.children)) {
        if (sibling !== modalRoot && sibling instanceof HTMLElement) {
          // Don't re-inert anything that was already inert.
          if (!sibling.hasAttribute("inert")) {
            sibling.setAttribute("inert", "");
            inertedSiblings.push(sibling);
          }
        }
      }
    }

    // Focus trap: Tab/Shift+Tab cycle within the card.
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Tab") return;
      const focusables = Array.from(
        card!.querySelectorAll<HTMLElement>(
          'input, button, [href], select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute("disabled"));
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      // Restore inert siblings.
      for (const el of inertedSiblings) {
        el.removeAttribute("inert");
      }
      // Restore focus to the trigger on close.
      (triggerRef.current as HTMLElement | null)?.focus?.();
    };
  }, [open]);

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
      <div
        ref={cardRef}
        // tabIndex -1 so the dialog itself can receive focus as fallback if
        // there are no focusable children (defensive — there always are).
        tabIndex={-1}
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

      {/* Backdrop — moved to AFTER the card in DOM order (Phase 5 audit fix).
          Previously the backdrop was the first focusable element inside the
          dialog, so keyboard users had to tab through the close button
          before reaching the title and consent checkboxes. */}
      <button
        type="button"
        aria-label="Close dialog"
        tabIndex={-1}
        onClick={onCancel}
        style={{
          position: "absolute",
          inset: 0,
          background: "rgba(17,17,17,0.55)",
          border: "none",
          cursor: "pointer",
          zIndex: -1,
        }}
      />
    </div>
  );
}
