"use client";

// InterviewConsentForm — candidate-facing consent panel on the booking page.
//
// Three optional checkboxes let the candidate record their preferences for
// recording, transcription, and feedback processing. Preferences are saved
// with a single server action call. The form is pre-filled from the current
// values held on the interview row so a return visit reflects prior choices.
//
// Styling: Play design system — .dsgn-play scope (opened by the page),
// .play-fieldset, .play-checkbox, .play-btn-primary, .play-saveindicator.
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
    <section style={{ marginTop: "clamp(40px, 6vw, 64px)", borderTop: "1px solid var(--line)", paddingTop: "clamp(28px, 4vw, 40px)" }}>
      {/* Section heading */}
      <div className="play-fieldset__legend">Your preferences</div>
      <h2 style={{ fontSize: "clamp(24px, 4vw, 32px)", fontWeight: 800, letterSpacing: "-0.025em", lineHeight: 1.08, color: "var(--ink)", margin: "12px 0 0" }}>
        How we can use your{" "}
        <span style={{ color: "var(--blue)" }}>interview</span>.
      </h2>
      <p style={{ marginTop: "12px", fontSize: "15px", lineHeight: 1.6, color: "var(--muted)", maxWidth: "56ch" }}>
        All three are optional. We&apos;ll only record or transcribe your
        interview if you say it&apos;s fine — and you can change your mind
        at any time by emailing us.
      </p>

      <form onSubmit={handleSubmit} style={{ marginTop: "20px" }} noValidate>
        <fieldset className="play-fieldset" style={{ border: "none", padding: 0, margin: 0 }}>
          <legend className="play-fieldset__legend" style={{ marginBottom: "16px" }}>
            Consent preferences
          </legend>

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
        </fieldset>

        {/* Submit */}
        <div style={{ marginTop: "20px" }}>
          <button
            type="submit"
            disabled={status === "saving"}
            className="play-btn play-btn-primary play-btn--sm"
            style={{ opacity: status === "saving" ? 0.55 : undefined }}
          >
            {status === "saving" ? "Saving…" : "Save preferences"}
          </button>
        </div>

        {/* Status feedback — aria-live so screen readers announce changes */}
        <div aria-live="polite" aria-atomic="true" style={{ marginTop: "14px", minHeight: "20px" }}>
          {status === "saved" && (
            <span className="play-saveindicator play-saveindicator--saved">
              <span className="play-saveindicator__dot" />
              Preferences saved. Thank you.
            </span>
          )}
          {status === "saving" && (
            <span className="play-saveindicator play-saveindicator--saving">
              <span className="play-saveindicator__dot" />
              Saving…
            </span>
          )}
          {status === "error" && (
            <span className="play-saveindicator play-saveindicator--error">
              <span className="play-saveindicator__dot" />
              {errorMsg}
            </span>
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
    <label htmlFor={id} className="play-checkbox" style={{ marginBottom: "10px" }}>
      <input
        type="checkbox"
        id={id}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="play-checkbox__label">{children}</span>
    </label>
  );
}
