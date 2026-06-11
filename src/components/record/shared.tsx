"use client";

// Shared bits for the Move-In Record builder: timestamp formatting, the
// debounced-save hook, and the two save-status surfaces (quiet dot, loud
// banner). The failure pattern matches the apply flow's FlowEngine: every
// failed save is visible, truthful about what is and isn't saved, and
// retryable — never silent.

import { useCallback, useEffect, useRef, useState } from "react";

// ── Timestamps ──────────────────────────────────────────────────────────────

// Fixed formatter (module init, deterministic): explicit Europe/London so the
// server render and the browser agree, whatever timezone either runs in.
// Output shape: "11 Jun 2026, 14:02".
const MOMENT_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Europe/London",
});

/** Format a stored ISO timestamp for display. Pure — no clock involved. */
export function formatMoment(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return MOMENT_FORMAT.format(d);
}

// Device-reported (EXIF) times: offset-less EXIF was stored as-if-UTC, so
// rendering in UTC reproduces the device's original wall-clock digits.
// Europe/London would shift them an hour during BST — showing a number the
// device never reported, under a label saying it did.
const DEVICE_MOMENT_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** Format a device-reported (EXIF) timestamp — original digits, no zone claim. */
export function formatDeviceMoment(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return DEVICE_MOMENT_FORMAT.format(d);
}

// ── Debounced save ──────────────────────────────────────────────────────────

export type SaveState = "idle" | "saving" | "saved" | "error";

export type SaveResult = { ok: true } | { ok: false; message: string };

const GENERIC_SAVE_FAIL =
  "We couldn't save just then — your words are still in this tab. Try again in a moment.";

/**
 * Debounce a server-action save. `save` MUST be referentially stable
 * (wrap it in useCallback at the call site). Exposes the save state, the
 * failure message, a `schedule(value)` to call on every change, and a
 * `retry()` that re-sends the latest value immediately.
 */
export function useDebouncedSave<T>(
  save: (value: T) => Promise<SaveResult>,
  delayMs = 800,
) {
  const [state, setState] = useState<SaveState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<T | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const run = useCallback(
    async (value: T) => {
      setState("saving");
      setMessage(null);
      try {
        const res = await save(value);
        if (res.ok) {
          setState("saved");
        } else {
          setState("error");
          setMessage(res.message);
        }
      } catch (err) {
        console.error("[record] save threw:", err);
        setState("error");
        setMessage(GENERIC_SAVE_FAIL);
      }
    },
    [save],
  );

  const schedule = useCallback(
    (value: T) => {
      pending.current = value;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        void run(value);
      }, delayMs);
    },
    [run, delayMs],
  );

  const retry = useCallback(() => {
    if (pending.current === null) return;
    if (timer.current) clearTimeout(timer.current);
    void run(pending.current);
  }, [run]);

  return { state, message, schedule, retry };
}

// ── Status surfaces ─────────────────────────────────────────────────────────

/** Quiet inline status word — same vocabulary as the apply flow's SaveDot. */
export function SaveDot({ state }: { state: SaveState }) {
  const text =
    state === "saving"
      ? "Saving…"
      : state === "saved"
        ? "Saved"
        : state === "error"
          ? "Save failed"
          : "";
  return (
    <span
      aria-live="polite"
      style={{
        fontFamily: "var(--flow-display)",
        fontSize: 13,
        fontWeight: 500,
        color: state === "error" ? "var(--error)" : "var(--muted)",
        minWidth: 70,
        textAlign: "right",
      }}
    >
      {text}
    </span>
  );
}

/** Loud, truthful, retryable failure banner. Rendered only when there IS a failure. */
export function SaveErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      className="play-flow__error"
      role="alert"
      style={{
        maxWidth: "none",
        margin: "10px 0 0",
        textAlign: "left",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        flexWrap: "wrap",
      }}
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onRetry}
        style={{
          background: "none",
          border: "none",
          padding: "4px 0",
          font: "inherit",
          fontWeight: 600,
          color: "inherit",
          textDecoration: "underline",
          cursor: "pointer",
          whiteSpace: "nowrap",
        }}
      >
        Try again
      </button>
    </div>
  );
}
