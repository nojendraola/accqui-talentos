"use client";

// Client control for the admin interviews board.
//
//   <ApproveButton> — in the "Ready to invite" list; approves a shortlisted
//   applicant for interview (creates the interview row + emails the booking
//   link). All per-interview scheduling now lives in InterviewScheduleCard on
//   the candidate profile.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveForInterview } from "@/app/admin/interviews/actions";

export function ApproveButton({
  applicantId,
  candidateName,
  label = "Approve for interview",
  pendingLabel = "Inviting…",
  doneLabel = "Invited ✓",
}: {
  applicantId: string;
  candidateName: string;
  /** Override the copy so this can double as a "Send booking link" control. */
  label?: string;
  pendingLabel?: string;
  doneLabel?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  function approve() {
    setError(null);
    startTransition(async () => {
      const res = await approveForInterview(applicantId);
      if (res.ok) {
        setDone(true);
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={approve}
        disabled={pending || done}
        aria-label={`${label} (${candidateName})`}
        className={[
          "inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius-md)] px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45",
          done
            ? "bg-[#1E6B40] text-white"
            : "bg-[var(--brand-navy)] text-[var(--brand-cream-admin)] hover:bg-[var(--brand-navy-2)]",
        ].join(" ")}
      >
        {pending ? pendingLabel : done ? doneLabel : label}
      </button>
      {error && (
        <span aria-live="polite" className="text-xs text-[#8A2C2C]">
          {error}
        </span>
      )}
    </div>
  );
}
