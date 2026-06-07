"use client";

// Client controls for the admin interviews page (Navy/Gold).
//
// Two exports:
//   <ApproveButton>            — in the "Ready to invite" list; approves a
//                                shortlisted applicant for interview.
//   <InterviewRecordControls>  — per interview row; records the booked time,
//                                meeting link, outcome, and notes.
//
// Both call the co-located server actions and router.refresh() on success so
// the server-rendered list reflects the new state.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  approveForInterview,
  recordInterviewDetails,
  recordInterviewOutcome,
} from "@/app/admin/interviews/actions";
import {
  INTERVIEW_OUTCOMES,
  INTERVIEW_OUTCOME_LABELS,
  type InterviewOutcome,
} from "@/lib/admin/status";

// ── Approve for interview ────────────────────────────────────────────────────

export function ApproveButton({
  applicantId,
  candidateName,
}: {
  applicantId: string;
  candidateName: string;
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
        aria-label={`Approve ${candidateName} for interview`}
        className={[
          "inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius-md)] px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45",
          done
            ? "bg-[#1E6B40] text-white"
            : "bg-[var(--brand-navy)] text-[var(--brand-cream-admin)] hover:bg-[var(--brand-navy-2)]",
        ].join(" ")}
      >
        {pending ? "Inviting…" : done ? "Invited ✓" : "Approve for interview"}
      </button>
      {error && (
        <span aria-live="polite" className="text-xs text-[#8A2C2C]">
          {error}
        </span>
      )}
    </div>
  );
}

// ── Record details + outcome ─────────────────────────────────────────────────

// Convert an ISO/UTC timestamp into the local "YYYY-MM-DDTHH:mm" string a
// <input type="datetime-local"> expects. Returns "" for null/invalid.
function toLocalInputValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

export function InterviewRecordControls({
  interviewId,
  scheduledAt,
  meetingUrl,
  outcome,
  notes,
}: {
  interviewId: string;
  scheduledAt: string | null;
  meetingUrl: string | null;
  outcome: InterviewOutcome;
  notes: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // Local form state, seeded from the server-rendered values.
  const [when, setWhen] = useState<string>(toLocalInputValue(scheduledAt));
  const [url, setUrl] = useState<string>(meetingUrl ?? "");
  const [result, setResult] = useState<InterviewOutcome>(outcome);
  const [note, setNote] = useState<string>(notes ?? "");

  const [message, setMessage] = useState<
    { kind: "ok" | "error"; text: string } | null
  >(null);

  function saveDetails() {
    setMessage(null);
    startTransition(async () => {
      const res = await recordInterviewDetails(interviewId, {
        // datetime-local has no timezone; the server treats it as local and
        // stores the resulting instant as ISO/UTC.
        scheduled_at: when || null,
        meeting_url: url || null,
      });
      if (res.ok) {
        setMessage({ kind: "ok", text: "Details saved." });
        router.refresh();
      } else {
        setMessage({ kind: "error", text: res.error });
      }
    });
  }

  function saveOutcome() {
    setMessage(null);
    startTransition(async () => {
      const res = await recordInterviewOutcome(interviewId, result, note);
      if (res.ok) {
        setMessage({ kind: "ok", text: "Outcome saved." });
        router.refresh();
      } else {
        setMessage({ kind: "error", text: res.error });
      }
    });
  }

  const inputClass =
    "w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] shadow-sm transition-colors focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40 disabled:opacity-60";
  const labelClass =
    "mb-1 block text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]";

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`when-${interviewId}`} className={labelClass}>
            Scheduled time
          </label>
          <input
            id={`when-${interviewId}`}
            type="datetime-local"
            value={when}
            disabled={pending}
            onChange={(e) => setWhen(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor={`url-${interviewId}`} className={labelClass}>
            Meeting link
          </label>
          <input
            id={`url-${interviewId}`}
            type="url"
            inputMode="url"
            placeholder="https://…"
            value={url}
            disabled={pending}
            onChange={(e) => setUrl(e.target.value)}
            className={inputClass}
          />
        </div>
      </div>
      <div>
        <button
          type="button"
          onClick={saveDetails}
          disabled={pending}
          className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-gold)]/60 bg-[var(--brand-gold)]/10 px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-gold)]/20 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save details"}
        </button>
      </div>

      <hr className="border-[var(--border)]" />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`outcome-${interviewId}`} className={labelClass}>
            Outcome
          </label>
          <select
            id={`outcome-${interviewId}`}
            value={result}
            disabled={pending}
            onChange={(e) => setResult(e.target.value as InterviewOutcome)}
            className={inputClass}
          >
            {INTERVIEW_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {INTERVIEW_OUTCOME_LABELS[o]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <label htmlFor={`notes-${interviewId}`} className={labelClass}>
          Notes
        </label>
        <textarea
          id={`notes-${interviewId}`}
          value={note}
          rows={3}
          disabled={pending}
          placeholder="How did it go? Private — only admins see this."
          onChange={(e) => setNote(e.target.value)}
          className={`${inputClass} resize-y leading-relaxed placeholder:text-[var(--brand-gray-admin)]/70`}
        />
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={saveOutcome}
          disabled={pending}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {pending ? "Saving…" : "Save outcome"}
        </button>
        {message && (
          <span
            aria-live="polite"
            className={
              message.kind === "error"
                ? "text-xs text-[#8A2C2C]"
                : "text-xs text-[var(--brand-gold)]"
            }
          >
            {message.text}
          </span>
        )}
      </div>
    </div>
  );
}
