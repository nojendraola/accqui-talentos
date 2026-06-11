"use client";

// Bulk decisions bar (Sprint 8B). Renders when the admin has selected
// applications; walks them through a deliberately heavy confirmation:
//
//   1. The FULL recipient list — every selected applicant by name, with
//      their email or an explicit "no email — status only" so nobody is
//      invisibly included or excluded.
//   2. A decision picker limited to Reject / Waitlist. Bulk accept does not
//      exist — acceptance stays an explicit one-at-a-time founder decision.
//   3. Type-the-count confirmation ("Type 12 to confirm") so the admin has
//      counted the blast radius before anything changes.
//
// After the action, the undo strip: the emails sit queued for 15 minutes and
// can be cancelled; the strip says plainly that statuses stay changed and
// only the emails are cancelled. Failures are surfaced verbatim, never
// swallowed.

import { useState, useTransition } from "react";
import {
  bulkDecide,
  cancelBulkBatch,
  type BulkDecideResult,
  type CancelBulkResult,
} from "@/app/admin/bulk-actions";

type Kind = "rejected" | "keep_warm";

const KIND_OPTIONS: Array<{ kind: Kind; label: string; detail: string }> = [
  {
    kind: "rejected",
    label: "Reject",
    detail: "Marks them rejected and queues the “not selected” email.",
  },
  {
    kind: "keep_warm",
    label: "Waitlist",
    detail: "Marks them waitlisted and queues the “yes-not-now” email.",
  },
];

export function BulkActionsBar({
  selected,
  onDone,
}: {
  selected: Array<{
    id: string;
    fullName: string;
    email: string | null;
    status: string;
  }>;
  onDone: () => void;
}) {
  const [kind, setKind] = useState<Kind | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkDecideResult | null>(null);
  const [cancelResult, setCancelResult] = useState<CancelBulkResult | null>(
    null,
  );
  const [pending, startTransition] = useTransition();

  const count = selected.length;
  const noEmailCount = selected.filter((s) => !s.email).length;
  const confirmReady = kind !== null && confirmText.trim() === String(count);

  if (count === 0 && !result) return null;

  function onConfirm() {
    if (!confirmReady || kind === null) return;
    setError(null);
    const ids = selected.map((s) => s.id);
    startTransition(async () => {
      try {
        const r = await bulkDecide(ids, kind);
        // r.message carries failures too — the result phase styles it red
        // when !r.ok, so no separate error state is needed here.
        setResult(r);
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : "The bulk action failed before anything was changed.",
        );
      }
    });
  }

  function onCancelEmails() {
    const batchId = result?.batchId;
    if (!batchId) return;
    setError(null);
    startTransition(async () => {
      try {
        const r = await cancelBulkBatch(batchId);
        // cancelResult renders its own success/failure styling.
        setCancelResult(r);
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : "Couldn't cancel the emails — they may still send.",
        );
      }
    });
  }

  // ── Result phase: summary + undo strip ────────────────────────────────────
  if (result) {
    const emailsStillQueued =
      result.batchId !== null && result.queuedEmails > 0 && cancelResult === null;
    return (
      <section
        aria-label="Bulk decision result"
        className="space-y-4 rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
      >
        <p
          role="status"
          className={[
            "text-sm leading-relaxed",
            result.ok ? "text-[var(--brand-ink-admin)]" : "text-red-800",
          ].join(" ")}
        >
          {result.message}
        </p>

        {emailsStillQueued && (
          <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--brand-gold)]/40 bg-[var(--brand-gold)]/[0.06] p-4">
            <p className="text-sm font-medium text-[var(--brand-ink-admin)]">
              {result.queuedEmails}{" "}
              {result.queuedEmails === 1 ? "email" : "emails"} queued — sending
              in 15 minutes.
            </p>
            <p className="text-xs text-[var(--brand-gray-admin)]">
              Statuses stay changed; only the emails are cancelled.
            </p>
            <button
              type="button"
              onClick={onCancelEmails}
              disabled={pending}
              className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-navy)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {pending ? "Cancelling…" : "Cancel the emails"}
            </button>
          </div>
        )}

        {cancelResult && (
          <p
            role="status"
            className={[
              "rounded-[var(--radius-md)] border p-3 text-sm",
              cancelResult.ok
                ? "border-[var(--border)] bg-[var(--brand-cream-admin)]/50 text-[var(--brand-ink-admin)]"
                : "border-red-300 bg-red-50 text-red-800",
            ].join(" ")}
          >
            {cancelResult.message}
            {cancelResult.ok &&
              cancelResult.cancelled > 0 &&
              cancelResult.cancelled < result.queuedEmails &&
              ` ${result.queuedEmails - cancelResult.cancelled} of the ${result.queuedEmails} had already been picked up for sending and could not be pulled back.`}
          </p>
        )}

        {error && !cancelResult && (
          <p
            role="alert"
            className="rounded-[var(--radius-md)] border border-red-300 bg-red-50 p-3 text-sm text-red-800"
          >
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={onDone}
          disabled={pending}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          Done
        </button>
      </section>
    );
  }

  // ── Configure phase: preview list, decision picker, typed confirmation ────
  return (
    <section
      aria-label="Bulk decisions"
      className="space-y-5 rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
    >
      <header className="space-y-1">
        <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
          {count} {count === 1 ? "application" : "applications"} selected
        </h2>
        <p className="text-xs text-[var(--brand-gray-admin)]">
          Reject or waitlist only — acceptance is never a bulk action. Decision
          emails are queued with a 15-minute window to cancel them.
        </p>
      </header>

      {/* Full recipient preview — every selected applicant, no sampling. */}
      <ul className="max-h-52 divide-y divide-[var(--border)] overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border)]">
        {selected.map((s) => (
          <li
            key={s.id}
            className="flex items-center justify-between gap-3 px-3 py-2"
          >
            <span className="min-w-0 truncate text-sm font-medium text-[var(--brand-ink-admin)]">
              {s.fullName}
            </span>
            {s.email ? (
              <span className="max-w-[55%] truncate text-xs text-[var(--brand-gray-admin)]">
                {s.email}
              </span>
            ) : (
              <span className="shrink-0 text-xs italic text-[var(--brand-gray-admin)]">
                no email — status only
              </span>
            )}
          </li>
        ))}
      </ul>
      {noEmailCount > 0 && (
        <p className="text-xs text-[var(--brand-gray-admin)]">
          {noEmailCount} of {count} {noEmailCount === 1 ? "has" : "have"} no
          email address — their status will change but no email will be queued.
        </p>
      )}

      {/* Decision picker — Reject / Waitlist ONLY. */}
      <fieldset className="space-y-2">
        <legend className="text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
          Decision
        </legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {KIND_OPTIONS.map((option) => {
            const active = kind === option.kind;
            return (
              <label
                key={option.kind}
                className={[
                  "cursor-pointer rounded-[var(--radius-md)] border p-3 transition-colors",
                  active
                    ? "border-[var(--brand-navy)] bg-[var(--brand-cream-admin)]/60"
                    : "border-[var(--border)] bg-white hover:border-[var(--brand-navy)]/40",
                ].join(" ")}
              >
                <input
                  type="radio"
                  name="bulk-decision-kind"
                  value={option.kind}
                  checked={active}
                  onChange={() => setKind(option.kind)}
                  className="sr-only"
                />
                <span className="block text-sm font-semibold text-[var(--brand-navy)]">
                  {option.label}
                </span>
                <span className="mt-0.5 block text-xs text-[var(--brand-gray-admin)]">
                  {option.detail}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* Type-the-count confirmation. */}
      <div className="space-y-2">
        <label
          htmlFor="bulk-confirm-count"
          className="block text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]"
        >
          Type {count} to confirm
        </label>
        <input
          id="bulk-confirm-count"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          placeholder={String(count)}
          className="w-32 rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] shadow-sm focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40"
        />
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-[var(--radius-md)] border border-red-300 bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onConfirm}
          disabled={!confirmReady || pending}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {pending
            ? "Working…"
            : kind === null
              ? "Choose a decision"
              : `${kind === "rejected" ? "Reject" : "Waitlist"} ${count} ${count === 1 ? "application" : "applications"}`}
        </button>
        <button
          type="button"
          onClick={onDone}
          disabled={pending}
          className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]/40 disabled:cursor-not-allowed disabled:opacity-45"
        >
          Cancel
        </button>
      </div>
    </section>
  );
}
