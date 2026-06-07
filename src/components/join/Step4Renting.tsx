"use client";

// Step 4 — Renting Experience.
// Renders the RENTING_EXPERIENCE section by mapping over its canonical
// question definitions (never hardcoding prompt text). Each question is
// rendered by its `type` via the shared `renderQuestion` helper below.
// Visual sub-sections group related questions without changing question order
// or wiring.

import { useState } from "react";
import { motion, AnimatePresence, easeOut } from "motion/react";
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

// Reduced-motion guard for YesNo follow-up reveal.
const FADE_SLIDE = {
  initial: { opacity: 0, y: -8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: { duration: 0.25, ease: easeOut },
};

function SectionEyebrow({ index, label }: { index: string; label: string }) {
  return (
    <p
      style={{
        fontSize: "11px",
        fontWeight: 800,
        textTransform: "uppercase",
        letterSpacing: "0.22em",
        color: "var(--brand-rust, var(--coral))",
        margin: "0 0 18px",
        userSelect: "none",
      }}
    >
      {index} · {label}
    </p>
  );
}

function SubSection({
  index,
  label,
  children,
}: {
  index: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
      <SectionEyebrow index={index} label={label} />
      {children}
    </div>
  );
}

function Divider() {
  return (
    <hr
      style={{
        border: "none",
        borderTop: "1px solid var(--line)",
        margin: "20px 0 16px",
      }}
    />
  );
}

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

  // Split canonical questions into logical visual groups.
  // Order is NEVER changed — these are index-based slices of the array.
  // RENTING_EXPERIENCE.questions = [
  //   0: ever_rented (yes-no)
  //   1: most_frustrating_part (textarea)
  //   2: issues_experienced (multi-select)
  //   3: issue_story (textarea, optional)
  //   4: wished_existed (textarea)
  //   5: ai_assistant_wish (textarea)
  // ]
  const qs = RENTING_EXPERIENCE.questions;
  const experienceGroup = qs.slice(0, 3);   // 0–2
  const hardestGroup    = qs.slice(3, 5);   // 3–4
  const wishGroup       = qs.slice(5);       // 5

  // ever_rented is index 0 — we want to smoothly reveal issue questions when yes.
  const everRented = answers["ever_rented"] === "yes";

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
      {/* ── 01 · What you've experienced ──────────────────── */}
      <SubSection index="01" label="What you've experienced">
        {/* ever_rented yes/no */}
        {renderQuestion(experienceGroup[0])}

        {/* Reveal richer experience questions only once they confirm renting */}
        <AnimatePresence>
          {everRented && (
            <motion.div
              {...FADE_SLIDE}
              style={{ display: "flex", flexDirection: "column", gap: 28 }}
            >
              {experienceGroup.slice(1).map(renderQuestion)}
            </motion.div>
          )}
        </AnimatePresence>
      </SubSection>

      <Divider />

      {/* ── 02 · What's been hardest ──────────────────────── */}
      <SubSection index="02" label="What's been hardest">
        {hardestGroup.map(renderQuestion)}
      </SubSection>

      <Divider />

      {/* ── 03 · What you wish existed ────────────────────── */}
      <SubSection index="03" label="What you wish existed">
        {wishGroup.map(renderQuestion)}
      </SubSection>
    </StepShell>
  );
}
