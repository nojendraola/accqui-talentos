"use client";

// Inline triage controls for a single bug report row.
// Severity + status selects with optimistic UI — the select reflects the new
// value immediately while the server action runs in the background. On error,
// it reverts to the last confirmed value.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setBugStatus, setBugSeverity } from "@/app/admin/bugs/actions";
import type { Database } from "@/lib/supabase/types";

type BugStatus = Database["public"]["Enums"]["bug_status"];
type BugSeverity = Database["public"]["Enums"]["bug_severity"];

const STATUS_OPTIONS: { value: BugStatus; label: string }[] = [
  { value: "new", label: "New" },
  { value: "triaged", label: "Triaged" },
  { value: "in_progress", label: "In progress" },
  { value: "fixed", label: "Fixed" },
  { value: "wont_fix", label: "Won't fix" },
];

const SEVERITY_OPTIONS: { value: BugSeverity; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "critical", label: "Critical" },
];

type Props = {
  reportId: string;
  initialStatus: BugStatus;
  initialSeverity: BugSeverity;
};

export function BugControls({ reportId, initialStatus, initialSeverity }: Props) {
  const [status, setStatus] = useState<BugStatus>(initialStatus);
  const [severity, setSeverity] = useState<BugSeverity>(initialSeverity);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  function handleStatusChange(event: React.ChangeEvent<HTMLSelectElement>) {
    const newStatus = event.target.value as BugStatus;
    const prevStatus = status;
    // Optimistic update.
    setStatus(newStatus);

    startTransition(async () => {
      try {
        await setBugStatus(reportId, newStatus);
        router.refresh();
      } catch {
        // Revert on error.
        setStatus(prevStatus);
      }
    });
  }

  function handleSeverityChange(event: React.ChangeEvent<HTMLSelectElement>) {
    const newSeverity = event.target.value as BugSeverity;
    const prevSeverity = severity;
    // Optimistic update.
    setSeverity(newSeverity);

    startTransition(async () => {
      try {
        await setBugSeverity(reportId, newSeverity);
        router.refresh();
      } catch {
        // Revert on error.
        setSeverity(prevSeverity);
      }
    });
  }

  const selectClass =
    "rounded-[var(--radius-sm)] border border-[var(--border)] bg-white px-2.5 py-1 text-xs font-medium text-[var(--brand-navy)] transition-opacity cursor-pointer focus:outline-none focus:ring-2 focus:ring-[var(--brand-navy)]/30 appearance-none";

  return (
    <div className={`flex flex-wrap items-center gap-2 ${isPending ? "opacity-60" : ""}`}>
      <label className="sr-only" htmlFor={`severity-${reportId}`}>
        Severity
      </label>
      <select
        id={`severity-${reportId}`}
        value={severity}
        onChange={handleSeverityChange}
        disabled={isPending}
        className={selectClass}
      >
        {SEVERITY_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>

      <label className="sr-only" htmlFor={`status-${reportId}`}>
        Status
      </label>
      <select
        id={`status-${reportId}`}
        value={status}
        onChange={handleStatusChange}
        disabled={isPending}
        className={selectClass}
      >
        {STATUS_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
