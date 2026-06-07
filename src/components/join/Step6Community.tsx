"use client";

// Step 6 — Community & Beta.
// The final step. Three opt-in consent toggles, an optional free-text note,
// an optional 60-second video intro (MediaCapture, built by another agent),
// and a required GDPR agreement. The only hard requirement here is GDPR.
//
// All values are stored as candidate_answers via props.setAnswer. The wizard's
// submit handler reads consent_* / gdpr_agreed back out and maps the consents
// onto applicants.consent_* (see submitApplication in app/join/apply/actions.ts).

import { useState } from "react";
import type { StepProps } from "./types";
import { Field, StepShell, YesNoField } from "./fields";
import { VoiceAnswerInput } from "./VoiceAnswerInput";
import { MediaCapture } from "./MediaCapture";

const CONSENTS: { key: string; prompt: string }[] = [
  {
    key: "consent_research",
    prompt:
      "Can we use your renting answers (anonymised) to shape what we build?",
  },
  {
    key: "consent_community",
    prompt: "Want to join the Accqui community? (Discord, events, feature votes)",
  },
  {
    key: "consent_beta",
    prompt: "Want early access to test what we ship?",
  },
];

export function Step6Community(props: StepProps) {
  const { applicantId, answers, setAnswer, onNext, onBack, saving } = props;
  const [error, setError] = useState<string>("");

  const gdprAgreed = answers["gdpr_agreed"] === "yes";

  function toggleGdpr(checked: boolean) {
    setAnswer("gdpr_agreed", checked ? "yes" : "");
    if (checked && error) setError("");
  }

  function handleNext() {
    // GDPR is the only hard requirement on this step.
    if (answers["gdpr_agreed"] !== "yes") {
      setError(
        "Please tick the box to confirm you're happy for us to store your application.",
      );
      return;
    }
    onNext();
  }

  return (
    <StepShell
      stepNumber={6}
      totalSteps={6}
      title="Join the movement."
      subtitle="The last step. Tell us how involved you want to be."
      saving={saving}
      onBack={onBack}
      onNext={handleNext}
      nextLabel="Submit application →"
    >
      {/* Consent toggles — all optional, default to no answer. */}
      {CONSENTS.map((c) => (
        <Field key={c.key} label={c.prompt}>
          <YesNoField
            value={answers[c.key] ?? ""}
            onChange={(v) => setAnswer(c.key, v)}
          />
        </Field>
      ))}

      <Field
        label="Anything else you'd like us to know?"
        helper="Optional. A sentence, a story, a question — whatever you'd like to add."
      >
        <VoiceAnswerInput
          value={answers["intro_note"] ?? ""}
          onChange={(v) => setAnswer("intro_note", v)}
          placeholder="Totally optional…"
          applicantId={applicantId}
          questionKey="intro_note"
          step={6}
        />
      </Field>

      {/* Optional video intro. MediaCapture handles its own recording/upload. */}
      <div>
        <span
          className="block text-xs font-bold uppercase tracking-[0.16em] mb-3"
          style={{ color: "var(--brand-ink)" }}
        >
          Say hello
        </span>
        <MediaCapture
          applicantId={applicantId}
          mode="video"
          label="Optional: a 60-second hello"
          helper="Record now or upload — totally optional, but a great way to stand out."
        />
      </div>

      {/* GDPR — the one hard requirement. Stored as gdpr_agreed = "yes"/"". */}
      <div className="border-t-[3px] border-[var(--brand-ink)] pt-8">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={gdprAgreed}
            onChange={(e) => toggleGdpr(e.target.checked)}
            required
            aria-required="true"
            aria-invalid={error ? true : undefined}
            className="mt-1 h-5 w-5 shrink-0 border-2 border-[var(--brand-ink)] accent-[var(--brand-rust)]"
          />
          <span className="text-base leading-relaxed" style={{ color: "var(--brand-ink)" }}>
            I&apos;ve read the{" "}
            <a
              href="/privacy"
              target="_blank"
              rel="noreferrer"
              className="underline font-medium"
              style={{ color: "var(--brand-rust)" }}
            >
              privacy notice
            </a>{" "}
            and agree to Accqui storing my application.
            <span className="ml-1" style={{ color: "var(--brand-rust)" }}>
              *
            </span>
          </span>
        </label>
        {error && (
          <p
            className="mt-3 text-sm font-medium"
            style={{ color: "var(--brand-rust)" }}
            role="alert"
          >
            {error}
          </p>
        )}
      </div>
    </StepShell>
  );
}
