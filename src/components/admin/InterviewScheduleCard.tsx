"use client";

// One clean, state-aware interview scheduler for the candidate profile. It only
// ever shows the next thing to do:
//   • no interview yet   → "Invite to interview"
//   • invited, no time   → offer a few slots (or set one fixed time)
//   • slots offered       → awaiting the candidate's pick (resend / edit)
//   • booked             → confirmed time + meeting link, reschedule / cancel,
//                          and (after it happens) the outcome.
// All writes reuse the existing co-located server actions; nothing here mutates
// the pipeline directly.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  approveForInterview,
  offerInterviewSlots,
  recordInterviewDetails,
  recordInterviewOutcome,
  cancelInterview,
} from "@/app/admin/interviews/actions";
import type { OfferedSlot } from "@/modules/talent/interviews/domain/offered-slots";
import {
  INTERVIEW_OUTCOMES,
  INTERVIEW_OUTCOME_LABELS,
  type InterviewOutcome,
} from "@/lib/admin/status";

export interface ScheduleInterview {
  id: string;
  scheduledAt: string | null;
  meetingUrl: string | null;
  outcome: InterviewOutcome;
  offeredSlots: OfferedSlot[];
  notes: string | null;
}

const slotFmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/London",
});
function fmtSlot(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : slotFmt.format(d);
}

// ISO → "YYYY-MM-DDTHH:mm" for a <input type="datetime-local">.
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const inputCls =
  "rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] shadow-sm transition-colors focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-gold)]/40 disabled:opacity-60";
const primaryBtn =
  "inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45";
const ghostBtn =
  "cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--brand-navy)] transition-colors hover:border-[var(--brand-navy)]/40 disabled:cursor-not-allowed disabled:opacity-60";
const labelCls =
  "mb-1 block text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]";

export function InterviewScheduleCard({
  applicantId,
  candidateName,
  interview,
}: {
  applicantId: string;
  candidateName: string;
  interview: ScheduleInterview | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const offered = interview?.offeredSlots ?? [];
  const booked = Boolean(interview?.scheduledAt);

  const [rows, setRows] = useState<{ when: string; duration: number }[]>(
    offered.length
      ? offered.map((s) => ({ when: toLocalInput(s.start), duration: s.durationMinutes }))
      : [{ when: "", duration: 30 }],
  );
  const [showFixed, setShowFixed] = useState(false);
  const [when, setWhen] = useState(toLocalInput(interview?.scheduledAt ?? null));
  const [meeting, setMeeting] = useState(interview?.meetingUrl ?? "");
  const [outcome, setOutcome] = useState<InterviewOutcome>(interview?.outcome ?? "pending");
  const [notes, setNotes] = useState(interview?.notes ?? "");

  function run(label: string, fn: () => Promise<{ ok: boolean; error?: string }>) {
    setMsg(null);
    startTransition(async () => {
      try {
        const res = await fn();
        if (res.ok) {
          setMsg({ kind: "ok", text: label });
          router.refresh();
        } else {
          setMsg({ kind: "error", text: res.error ?? "Something went wrong." });
        }
      } catch {
        setMsg({ kind: "error", text: "Something went wrong. Please try again." });
      }
    });
  }

  const invite = () =>
    run("Invited. Booking link sent.", () => approveForInterview(applicantId));
  const resend = () =>
    run("Booking link resent.", () => approveForInterview(applicantId));
  const offerSlots = () => {
    const slots: OfferedSlot[] = rows
      .filter((r) => r.when.trim())
      .map((r) => ({
        start: new Date(r.when).toISOString(),
        durationMinutes: r.duration > 0 ? Math.round(r.duration) : 30,
      }));
    run(slots.length ? "Times offered." : "Times cleared.", () =>
      offerInterviewSlots(interview!.id, slots),
    );
  };
  const saveFixed = () =>
    run("Time saved.", () =>
      recordInterviewDetails(interview!.id, {
        scheduled_at: when || null,
        meeting_url: meeting || null,
      }),
    );
  const saveMeeting = () =>
    run("Meeting link saved.", () =>
      recordInterviewDetails(interview!.id, {
        scheduled_at: interview!.scheduledAt,
        meeting_url: meeting || null,
      }),
    );
  const cancel = () =>
    run("Interview cancelled. The candidate has been told.", () =>
      cancelInterview(interview!.id),
    );
  const reopen = () =>
    run("Re-opened. Offer new times.", () =>
      recordInterviewOutcome(interview!.id, "pending"),
    );
  const saveOutcome = () =>
    run("Outcome saved.", () =>
      recordInterviewOutcome(interview!.id, outcome, notes),
    );

  // ── State: no interview yet ───────────────────────────────────────────────
  if (!interview) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-[var(--brand-gray-admin)]">
          {candidateName} hasn&apos;t been invited to interview yet.
        </p>
        <button type="button" onClick={invite} disabled={pending} className={primaryBtn}>
          {pending ? "Inviting…" : "Invite to interview"}
        </button>
        <Msg msg={msg} />
      </div>
    );
  }

  // ── State: cancelled ──────────────────────────────────────────────────────
  if (interview.outcome === "cancelled") {
    return (
      <div className="space-y-3">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FBEDED] px-2.5 py-0.5 text-xs font-medium text-[#8A2C2C] ring-1 ring-inset ring-[#EFC9C9]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#8A2C2C]" />
          Cancelled
        </span>
        <p className="text-sm text-[var(--brand-gray-admin)]">
          This interview was cancelled and the candidate was notified. Re-open it
          to offer new times.
        </p>
        <button type="button" onClick={reopen} disabled={pending} className={primaryBtn}>
          {pending ? "Re-opening…" : "Offer new times"}
        </button>
        <Msg msg={msg} />
      </div>
    );
  }

  // ── State: booked ─────────────────────────────────────────────────────────
  if (booked) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F6EC] px-2.5 py-0.5 text-xs font-medium text-[#176437] ring-1 ring-inset ring-[#B2E3C2]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#1E6B40]" />
            Booked
          </span>
          <span className="text-sm font-medium text-[var(--brand-ink-admin)]">
            {fmtSlot(interview.scheduledAt as string)}{" "}
            <span className="text-xs font-normal text-[var(--brand-gray-admin)]">(UK time)</span>
          </span>
        </div>

        {/* Reschedule — edit the time directly; saving emails the candidate. */}
        <div>
          <label htmlFor="sc-when" className={labelCls}>
            Scheduled time
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="sc-when"
              type="datetime-local"
              value={when}
              disabled={pending}
              onChange={(e) => setWhen(e.target.value)}
              className={`${inputCls} max-w-[220px]`}
            />
            <button type="button" onClick={saveFixed} disabled={pending} className={ghostBtn}>
              Save new time
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="sc-meeting" className={labelCls}>
            Meeting link
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="sc-meeting"
              type="url"
              inputMode="url"
              placeholder="https://…"
              value={meeting}
              disabled={pending}
              onChange={(e) => setMeeting(e.target.value)}
              className={`${inputCls} min-w-[220px] flex-1`}
            />
            <button type="button" onClick={saveMeeting} disabled={pending} className={ghostBtn}>
              Save link
            </button>
          </div>
        </div>

        <div>
          <button type="button" onClick={cancel} disabled={pending} className={ghostBtn}>
            Cancel interview
          </button>
        </div>

        <div className="border-t border-[var(--border)] pt-4">
          <p className={labelCls}>After the interview</p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={outcome}
              disabled={pending}
              onChange={(e) => setOutcome(e.target.value as InterviewOutcome)}
              className={`${inputCls} max-w-[180px]`}
              aria-label="Interview outcome"
            >
              {INTERVIEW_OUTCOMES.filter(
                (o) => o !== "cancelled" && o !== "rescheduled",
              ).map((o) => (
                <option key={o} value={o}>
                  {INTERVIEW_OUTCOME_LABELS[o]}
                </option>
              ))}
            </select>
            <button type="button" onClick={saveOutcome} disabled={pending} className={ghostBtn}>
              Save outcome
            </button>
          </div>
          <textarea
            value={notes}
            rows={2}
            disabled={pending}
            placeholder="Private notes (admins only)."
            onChange={(e) => setNotes(e.target.value)}
            className={`${inputCls} mt-2 w-full resize-y leading-relaxed placeholder:text-[var(--brand-gray-admin)]/70`}
          />
        </div>
        <Msg msg={msg} />
      </div>
    );
  }

  // ── State: invited, not booked → offer times (or set a fixed one) ─────────
  return (
    <div className="space-y-4">
      <p className="text-sm text-[var(--brand-gray-admin)]">
        {offered.length > 0
          ? `${offered.length} time${offered.length === 1 ? "" : "s"} offered. Waiting for ${candidateName} to pick one.`
          : "Offer a few times. The candidate picks one and it books itself."}
      </p>

      {offered.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {offered.map((s) => (
            <span
              key={s.start}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--brand-cream-admin)]/40 px-2.5 py-1 text-xs text-[var(--brand-ink-admin)]"
            >
              {fmtSlot(s.start)} · {s.durationMinutes} min
            </span>
          ))}
        </div>
      )}

      <div className="space-y-2">
        {rows.map((row, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input
              type="datetime-local"
              value={row.when}
              disabled={pending}
              aria-label={`Time ${i + 1}`}
              onChange={(e) =>
                setRows((rs) => rs.map((r, j) => (j === i ? { ...r, when: e.target.value } : r)))
              }
              className={`${inputCls} max-w-[210px]`}
            />
            <input
              type="number"
              min={5}
              step={5}
              value={row.duration}
              disabled={pending}
              aria-label={`Duration ${i + 1} (minutes)`}
              onChange={(e) =>
                setRows((rs) =>
                  rs.map((r, j) => (j === i ? { ...r, duration: Number(e.target.value) } : r)),
                )
              }
              className={`${inputCls} max-w-[80px]`}
            />
            <span className="text-xs text-[var(--brand-gray-admin)]">min</span>
            <button
              type="button"
              disabled={pending}
              aria-label={`Remove time ${i + 1}`}
              onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : rs))}
              className={ghostBtn}
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={pending}
          onClick={() => setRows((rs) => [...rs, { when: "", duration: 30 }])}
          className="cursor-pointer text-xs font-medium text-[var(--brand-navy)] underline-offset-2 hover:underline disabled:opacity-60"
        >
          + Add another time
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={offerSlots} disabled={pending} className={primaryBtn}>
          {pending ? "Saving…" : offered.length > 0 ? "Update offered times" : "Send times to candidate"}
        </button>
        <button type="button" onClick={resend} disabled={pending} className={ghostBtn}>
          Resend link
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => setShowFixed((v) => !v)}
          className="cursor-pointer text-xs font-medium text-[var(--brand-gray-admin)] underline-offset-2 hover:underline disabled:opacity-60"
        >
          {showFixed ? "Hide fixed time" : "Set one fixed time instead"}
        </button>
      </div>

      {showFixed && (
        <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--brand-cream-admin)]/30 p-3">
          <p className={labelCls}>Fixed time (already agreed)</p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="datetime-local"
              value={when}
              disabled={pending}
              aria-label="Fixed interview time"
              onChange={(e) => setWhen(e.target.value)}
              className={`${inputCls} max-w-[210px]`}
            />
            <input
              type="url"
              inputMode="url"
              placeholder="Meeting link (optional)"
              value={meeting}
              disabled={pending}
              aria-label="Meeting link"
              onChange={(e) => setMeeting(e.target.value)}
              className={`${inputCls} min-w-[180px] flex-1`}
            />
            <button type="button" onClick={saveFixed} disabled={pending} className={ghostBtn}>
              Save time
            </button>
          </div>
        </div>
      )}

      <Msg msg={msg} />
    </div>
  );
}

function Msg({ msg }: { msg: { kind: "ok" | "error"; text: string } | null }) {
  if (!msg) return null;
  return (
    <span
      aria-live="polite"
      className={
        msg.kind === "error"
          ? "block text-xs text-[#8A2C2C]"
          : "block text-xs text-[var(--brand-gold)]"
      }
    >
      {msg.text}
    </span>
  );
}
