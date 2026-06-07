"use client";

// Step 5 — Move-in & moving on.
// Renders four research sections in sequence on a single step:
// Viewing Experience, Move-In Evidence, Deposit Protection, Product Discovery.
// Each section gets a small sub-heading; questions map over their canonical
// definitions (never hardcoding prompt text).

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
import {
  VIEWING_EXPERIENCE,
  MOVE_IN_EVIDENCE,
  DEPOSIT_PROTECTION,
  PRODUCT_DISCOVERY,
  type Question,
  type QuestionSection,
} from "@/lib/constants/research-questions";

const SECTIONS: QuestionSection[] = [
  VIEWING_EXPERIENCE,
  MOVE_IN_EVIDENCE,
  DEPOSIT_PROTECTION,
  PRODUCT_DISCOVERY,
];

export function Step5MoveIn(props: StepProps) {
  const { answers, setAnswer, onNext, onBack, saving } = props;
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Map a question to its field component, reading/writing via the answer map.
  // Duplicated intentionally in Step4Renting so the two files stay independent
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
            step={5}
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
    for (const section of SECTIONS) {
      for (const question of section.questions) {
        if (question.optional) continue;
        const value = (answers[question.key] ?? "").trim();
        // multi-select answers are JSON arrays — empty serialises to "[]" or "".
        const isEmpty = value === "" || value === "[]";
        if (isEmpty) {
          next[question.key] = "A quick answer here, please — it really helps.";
        }
      }
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  return (
    <StepShell
      stepNumber={5}
      totalSteps={6}
      title="Move-in & moving on."
      subtitle="The bit that matters most to us — your honest experience of evidence and deposits."
      saving={saving}
      onBack={onBack}
      onNext={() => {
        if (validate()) onNext();
      }}
      nextLabel="Continue →"
    >
      {SECTIONS.map((section, i) => (
        <section
          key={section.id}
          className={
            i > 0 ? "space-y-8 border-t border-[var(--brand-ink)]/20 pt-12" : "space-y-8"
          }
        >
          <div>
            {/* uppercase tracked rust eyebrow */}
            <span
              className="block text-xs font-bold uppercase tracking-[0.22em] mb-2"
              style={{ color: "var(--brand-rust)" }}
            >
              Section {i + 1}
            </span>
            {/* DM-Serif subheading: the canonical section title */}
            <h2
              className="text-3xl md:text-4xl leading-tight"
              style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
            >
              {section.title}
            </h2>
            {section.description && (
              <p className="mt-2 text-base" style={{ color: "var(--brand-gray)" }}>
                {section.description}
              </p>
            )}
          </div>
          {section.questions.map(renderQuestion)}
        </section>
      ))}
    </StepShell>
  );
}
