"use client";

// Status control for a candidate profile. A select of every application_status
// value; changing it calls the updateApplicantStatus server action with an
// optimistic update and inline confirmation. Navy/Gold styling.
import { useState, useTransition } from "react";
import { updateApplicantStatus } from "@/app/admin/actions";
import {
  APPLICATION_STATUSES,
  STATUS_BADGE,
  STATUS_LABELS,
  type ApplicationStatus,
} from "@/lib/admin/status";

export function StatusControl({
  applicantId,
  status,
}: {
  applicantId: string;
  status: ApplicationStatus;
}) {
  const [current, setCurrent] = useState<ApplicationStatus>(status);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onChange(next: ApplicationStatus) {
    const previous = current;
    setCurrent(next); // optimistic
    setError(null);
    setConfirm(null);

    startTransition(async () => {
      try {
        await updateApplicantStatus(applicantId, next);
        setConfirm(`Status set to “${STATUS_LABELS[next]}”`);
      } catch (e) {
        setCurrent(previous); // roll back
        setError(e instanceof Error ? e.message : "Could not update status");
      }
    });
  }

  const badge = STATUS_BADGE[current];

  return (
    <div className="space-y-2">
      <label
        htmlFor="status-control"
        className="block text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]"
      >
        Status
      </label>
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="inline-block h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: badge.fg }}
        />
        <select
          id="status-control"
          value={current}
          disabled={pending}
          onChange={(e) => onChange(e.target.value as ApplicationStatus)}
          className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] shadow-sm transition-colors focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40 disabled:opacity-60"
        >
          {APPLICATION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </div>

      <div aria-live="polite" className="min-h-[1.25rem] text-xs">
        {pending && (
          <span className="text-[var(--brand-gray-admin)]">Saving…</span>
        )}
        {!pending && confirm && (
          <span className="text-[var(--brand-gold)]">{confirm}</span>
        )}
        {!pending && error && <span className="text-[#8A2C2C]">{error}</span>}
      </div>
    </div>
  );
}
