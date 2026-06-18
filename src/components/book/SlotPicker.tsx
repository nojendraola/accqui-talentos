"use client";

// Candidate slot picker for /book/<interviewId>. Renders the admin-offered
// times as buttons; choosing one calls selectInterviewSlot (which re-validates
// the choice server-side) and refreshes the page into the "booked" state.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { selectInterviewSlot } from "@/app/book/[interviewId]/actions";

export interface BookSlot {
  start: string;
  durationMinutes: number;
}

const slotFmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/London",
});

export function SlotPicker({
  interviewId,
  slots,
}: {
  interviewId: string;
  slots: BookSlot[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [choosing, setChoosing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function choose(start: string) {
    if (pending) return;
    setChoosing(start);
    setError(null);
    startTransition(async () => {
      const res = await selectInterviewSlot(interviewId, start);
      if (res.ok) {
        router.refresh();
      } else {
        setError(res.error ?? "Couldn't book that time. Please try another.");
        setChoosing(null);
      }
    });
  }

  return (
    <div className="play-card" style={{ marginTop: "clamp(28px, 4vw, 40px)" }}>
      <p style={{ fontSize: "16px", fontWeight: 600, color: "var(--ink)" }}>
        Pick a time that suits you
      </p>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          marginTop: "16px",
        }}
      >
        {slots.map((s) => (
          <button
            key={s.start}
            type="button"
            onClick={() => choose(s.start)}
            disabled={pending}
            className="play-btn play-btn-ghost"
            style={{
              justifyContent: "space-between",
              opacity: pending && choosing !== s.start ? 0.5 : 1,
            }}
          >
            <span>{slotFmt.format(new Date(s.start))}</span>
            <span style={{ color: "var(--muted)", fontSize: "13px" }}>
              {choosing === s.start && pending ? "Booking…" : `${s.durationMinutes} min`}
            </span>
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" style={{ marginTop: "12px", fontSize: "14px", color: "#8A2C2C" }}>
          {error}
        </p>
      )}
    </div>
  );
}
