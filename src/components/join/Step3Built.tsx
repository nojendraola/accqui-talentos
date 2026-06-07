"use client";

// Step 3 of 6 — "What you've built". Free-text on a thing they've made, optional
// links and involvement, plus a CV + portfolio upload area. Answers go to
// candidate_answers via props.setAnswer; files go to candidate-files via the
// reusable UploadField. Only `built_what` is required.

import { useState } from "react";
import type { StepProps } from "./types";
import { StepShell, Field } from "./fields";
import { VoiceAnswerInput } from "./VoiceAnswerInput";
import { UploadField } from "./UploadField";

export function Step3Built(props: StepProps) {
  const { answers, setAnswer } = props;
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Read an answer and clear its error as the user edits.
  function update(key: string, value: string) {
    setAnswer(key, value);
    if (errors[key]) setErrors((e) => ({ ...e, [key]: "" }));
  }

  function handleNext() {
    const next: Record<string, string> = {};
    if (!(answers.built_what ?? "").trim())
      next.built_what = "Tell us about one thing you've made — anything that's yours.";

    setErrors(next);
    if (Object.keys(next).length === 0) props.onNext();
  }

  return (
    <StepShell
      stepNumber={3}
      totalSteps={6}
      title="Show us what you've built."
      subtitle="A project, a product, a design, a piece of writing, an event you ran. Anything that's yours."
      saving={props.saving}
      onBack={props.onBack}
      onNext={handleNext}
    >
      <Field
        label="What have you built or made? Tell us about one thing in detail."
        error={errors.built_what}
        required
      >
        <VoiceAnswerInput
          value={answers.built_what ?? ""}
          onChange={(v) => update("built_what", v)}
          rows={6}
          applicantId={props.applicantId}
          questionKey="built_what"
          step={3}
        />
      </Field>

      <Field
        label="Links to it? Drop them here."
        helper="GitHub, Behance, a live URL, a Google Doc — whatever shows it best."
      >
        <VoiceAnswerInput
          value={answers.built_links ?? ""}
          onChange={(v) => update("built_links", v)}
          rows={3}
          applicantId={props.applicantId}
          questionKey="built_links"
          step={3}
        />
      </Field>

      <Field label="Clubs, societies, side projects, communities you've been part of?">
        <VoiceAnswerInput
          value={answers.built_involvement ?? ""}
          onChange={(v) => update("built_involvement", v)}
          rows={4}
          applicantId={props.applicantId}
          questionKey="built_involvement"
          step={3}
        />
      </Field>

      {/* Uploads — candidate-files bucket, optional. */}
      <fieldset className="border-t border-[var(--brand-ink)]/20 pt-8 space-y-6">
        <legend
          className="text-xs font-bold uppercase tracking-[0.22em] mb-4"
          style={{ color: "var(--brand-rust)" }}
        >
          Bring the receipts · all optional
        </legend>

        <UploadField
          applicantId={props.applicantId}
          kind="cv"
          label="Your CV"
          helper="PDF preferred · up to 25 MB"
        />

        <UploadField
          applicantId={props.applicantId}
          kind="portfolio"
          label="Portfolio or work samples"
          helper="PDF or images · optional"
        />
      </fieldset>
    </StepShell>
  );
}
