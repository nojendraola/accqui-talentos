"use client";

// Step 4 — Renting Experience.
// Renders the RENTING_EXPERIENCE section by mapping over its canonical
// question definitions (never hardcoding prompt text). Each question is
// rendered by its `type` via the shared `renderQuestion` helper below.

import { useState } from "react";
import type { StepProps } from "./types";
import {
  Field,
  StepShell,
  TextInput,
  YesNoField,
  SingleSelectField,
  MultiSelectField,
} from "./fields";
import { VoiceAnswerInput } from "./VoiceAnswerInput";
import { RENTING_EXPERIENCE, type Question } from "@/lib/constants/research-questions";

export function Step4Renting(props: StepProps) {
  const { answers, setAnswer, onNext, onBack, saving } = props;
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Map a question to its field component, reading/writing via the answer map.
  // Duplicated intentionally in Step5MoveIn so the two files stay independent
  // (no shared helper file, to avoid collisions with other agents).
  function renderQuestion(question: Question) {
    const value = answers[question.key] ?? "";
    const set = (v: string) => {
      setAnswer(question.key, v);
      if (errors[question.key]) {
        setErrors((e) => ({ ...e, [question.key]: "" }));
      }
    };

    let control: React.ReactNode;
    switch (question.type) {
      case "textarea":
        control = (
          <VoiceAnswerInput
            value={value}
            onChange={set}
            applicantId={props.applicantId}
            questionKey={question.key}
            step={4}
          />
        );
        break;
      case "text":
        control = <TextInput value={value} onChange={set} />;
        break;
      case "yes-no":
        control = <YesNoField value={value} onChange={set} />;
        break;
      case "single-select":
        control = (
          <SingleSelectField value={value} onChange={set} choices={question.choices ?? []} />
        );
        break;
      case "multi-select":
        // MultiSelectField serialises to/from a JSON array string itself.
        control = (
          <MultiSelectField value={value} onChange={set} choices={question.choices ?? []} />
        );
        break;
    }

    return (
      <Field
        key={question.key}
        label={question.prompt}
        helper={question.helper}
        error={errors[question.key]}
        required={!question.optional}
      >
        {control}
      </Field>
    );
  }

  function validate(): boolean {
    const next: Record<string, string> = {};
    for (const question of RENTING_EXPERIENCE.questions) {
      if (question.optional) continue;
      const value = (answers[question.key] ?? "").trim();
      // multi-select answers are JSON arrays — an empty selection serialises
      // to "[]" or "", both of which should count as unanswered.
      const isEmpty = value === "" || value === "[]";
      if (isEmpty) {
        next[question.key] = "A quick answer here, please — it really helps.";
      }
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  return (
    <StepShell
      stepNumber={4}
      totalSteps={6}
      title="Your renting story."
      subtitle={RENTING_EXPERIENCE.description}
      saving={saving}
      onBack={onBack}
      onNext={() => {
        if (validate()) onNext();
      }}
    >
      {RENTING_EXPERIENCE.questions.map(renderQuestion)}
    </StepShell>
  );
}
