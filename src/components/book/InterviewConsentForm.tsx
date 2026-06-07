"use client";

// InterviewConsentForm — candidate-facing consent panel on the booking page.
//
// Three optional checkboxes let the candidate record their preferences for
// recording, transcription, and feedback processing. Preferences are saved
// with a single server action call. The form is pre-filled from the current
// values held on the interview row so a return visit reflects prior choices.
//
// Styling: Mission palette — paper background, ink borders, rust accents, hard
// edges (no border-radius). Mirrors the booking page's visual language exactly.
//
// Lint compliance: no setState inside a useEffect body. The `saved` / `error`
// state is driven exclusively by the form-submit handler.

import { useState } from "react";
import { recordInterviewConsent } from "@/app/book/[interviewId]/actions";

export interface InterviewConsentFormProps {
  interviewId: string;
  /** Current persisted values — pre-fill the checkboxes on first load. */
  initialRecording: boolean;
  initialTranscript: boolean;
  initialFeedbackProcessing: boolean;
}

export function InterviewConsentForm({
  interviewId,
  initialRecording,
  initialTranscript,
  initialFeedbackProcessing,
}: InterviewConsentFormProps) {
  const [recording, setRecording] = useState(initialRecording);
  const [transcript, setTranscript] = useState(initialTranscript);
  const [feedbackProcessing, setFeedbackProcessing] = useState(
    initialFeedbackProcessing,
  );

  // "saved" / "error" / "idle" — driven from the submit handler only.
  type Status = "idle" | "saving" | "saved" | "error";
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState<string>("");

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatus("saving");
    setErrorMsg("");

    const result = await recordInterviewConsent(interviewId, {
      recording,
      transcript,
      feedbackProcessing,
    });

    if (result.ok) {
      setStatus("saved");
    } else {
      setStatus("error");
      setErrorMsg(
        result.error ?? "Something went wrong. Please try again.",
      );
    }
  }

  // Reset the status indicator when the user changes a checkbox so they can
  // save again after adjusting their choices.
  function handleChange(
    setter: (v: boolean) => void,
    value: boolean,
  ) {
    setter(value);
    if (status === "saved" || status === "error") setStatus("idle");
  }

  return (
    <section className="mt-14 border-t-2 border-[var(--brand-ink)] pt-10">
      {/* Section heading */}
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--brand-rust)]">
        Your preferences
      </p>
      <h2
        className="mt-3 text-2xl leading-tight md:text-3xl"
        style={{ fontFamily: "var(--font-dm-serif)" }}
      >
        How we can use your{" "}
        <span className="italic" style={{ color: "var(--brand-rust)" }}>
          interview
        </span>
        .
      </h2>
      <p className="mt-3 max-w-prose text-sm leading-relaxed text-[var(--brand-gray)]">
        All three are optional. We&apos;ll only record or transcribe your
        interview if you say it&apos;s fine — and you can change your mind
        at any time by emailing us.
      </p>

      <form onSubmit={handleSubmit} className="mt-6 space-y-5" noValidate>
        {/* Checkbox 1 — recording */}
        <ConsentCheckbox
          id="consent-recording"
          checked={recording}
          onChange={(v) => handleChange(setRecording, v)}
        >
          I&apos;m happy for my interview to be recorded.
        </ConsentCheckbox>

        {/* Checkbox 2 — transcript */}
        <ConsentCheckbox
          id="consent-transcript"
          checked={transcript}
          onChange={(v) => handleChange(setTranscript, v)}
        >
          If my interview is transcribed, Accqui may use the transcript to
          help the team review it fairly.
        </ConsentCheckbox>

        {/* Checkbox 3 — feedback processing */}
        <ConsentCheckbox
          id="consent-feedback"
          checked={feedbackProcessing}
          onChange={(v) => handleChange(setFeedbackProcessing, v)}
        >
          If I&apos;m not selected after interview, Accqui may use my
          transcript and interview notes to create helpful feedback for me.
        </ConsentCheckbox>

        {/* Submit */}
        <div className="pt-2">
          <button
            type="submit"
            disabled={status === "saving"}
            className="border-2 border-[var(--brand-ink)] bg-[var(--brand-ink)] px-6 py-2.5 text-sm font-semibold text-[var(--brand-paper)] transition-opacity hover:opacity-80 disabled:opacity-50"
          >
            {status === "saving" ? "Saving…" : "Save preferences"}
          </button>
        </div>

        {/* Status feedback — aria-live so screen readers announce changes */}
        <div aria-live="polite" aria-atomic="true">
          {status === "saved" && (
            <p className="text-sm font-medium text-[var(--brand-forest)]">
              Preferences saved. Thank you.
            </p>
          )}
          {status === "error" && (
            <p className="text-sm font-medium text-[var(--brand-rust)]">
              {errorMsg}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}

// ── Internal checkbox primitive ───────────────────────────────────────────────

interface ConsentCheckboxProps {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
}

function ConsentCheckbox({
  id,
  checked,
  onChange,
  children,
}: ConsentCheckboxProps) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-[var(--brand-ink)]"
    >
      {/* Custom checkbox — hard-edged, ink border, rust fill when checked */}
      <span className="relative mt-0.5 flex-shrink-0">
        <input
          type="checkbox"
          id={id}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        {/* Visual box */}
        <span
          aria-hidden="true"
          className="block h-5 w-5 border-2 border-[var(--brand-ink)] bg-[var(--brand-paper)] peer-checked:bg-[var(--brand-rust)] peer-checked:border-[var(--brand-rust)] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--brand-rust)] transition-colors"
        />
        {/* Checkmark — shown when checked */}
        {checked && (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-auto h-3 w-3 text-[var(--brand-paper)]"
            viewBox="0 0 12 12"
            fill="none"
          >
            <path
              d="M1.5 6.5L4.5 9.5L10.5 3"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
      <span>{children}</span>
    </label>
  );
}
