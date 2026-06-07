"use client";

// Step 2 of 6 — "About You". Composes the shared field primitives in the
// Mission style. Answers are written to candidate_answers via props.setAnswer
// (the wizard handles step + autosave). No local state for answers — the
// answer map is the source of truth; we keep only transient validation errors.

import { useState } from "react";
import { motion, AnimatePresence, easeOut } from "motion/react";
import type { StepProps } from "./types";
import { StepShell, Field, YesNoField } from "./fields";
import { VoiceAnswerInput } from "./VoiceAnswerInput";

// Reduced-motion media query guard for AnimatePresence children.
const FADE_SLIDE = {
  initial: { opacity: 0, y: -8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: { duration: 0.25, ease: easeOut },
};

// Eyebrow marker used above each sub-section.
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

// Wrapper that adds generous breathing room between sub-sections.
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
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 28,
      }}
    >
      <SectionEyebrow index={index} label={label} />
      {children}
    </div>
  );
}

// Spacer between sub-sections.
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

export function Step2AboutYou(props: StepProps) {
  const { answers, setAnswer } = props;
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Convenience: read an answer, clearing its error as the user edits.
  function update(key: string, value: string) {
    setAnswer(key, value);
    if (errors[key]) setErrors((e) => ({ ...e, [key]: "" }));
  }

  function handleNext() {
    const next: Record<string, string> = {};
    if (!(answers.about_leadership ?? "").trim())
      next.about_leadership = "We'd love to hear one example — anything counts.";
    if (!(answers.about_motivation ?? "").trim())
      next.about_motivation = "Tell us, in your own words. There's no wrong answer.";
    if (!(answers.about_proud ?? "").trim())
      next.about_proud = "Pick one thing you're proud of and tell us about it.";

    setErrors(next);
    if (Object.keys(next).length === 0) props.onNext();
  }

  const startedAtStartup = (answers.about_startup ?? "") === "yes";

  return (
    <StepShell
      stepNumber={2}
      totalSteps={6}
      title="A little about you."
      subtitle="No CV-speak. Just tell us how you think."
      saving={props.saving}
      onBack={props.onBack}
      onNext={handleNext}
    >
      {/* ── 01 · Your story ─────────────────────────────── */}
      <SubSection index="01" label="Your story">
        <Field
          label="Tell us about a time you led something."
          helper="A team, a project, a society, a group chat that got organised — anything. What did you do, what happened?"
          error={errors.about_leadership}
          required
        >
          <VoiceAnswerInput
            value={answers.about_leadership ?? ""}
            onChange={(v) => update("about_leadership", v)}
            rows={6}
            applicantId={props.applicantId}
            questionKey="about_leadership"
            step={2}
          />
        </Field>

        <Field
          label="What have you made or done that you're proud of?"
          error={errors.about_proud}
          required
        >
          <VoiceAnswerInput
            value={answers.about_proud ?? ""}
            onChange={(v) => update("about_proud", v)}
            rows={6}
            applicantId={props.applicantId}
            questionKey="about_proud"
            step={2}
          />
        </Field>

        <Field label="Describe a hard problem you solved, and how you cracked it.">
          <VoiceAnswerInput
            value={answers.about_hard_problem ?? ""}
            onChange={(v) => update("about_hard_problem", v)}
            rows={6}
            applicantId={props.applicantId}
            questionKey="about_hard_problem"
            step={2}
          />
        </Field>
      </SubSection>

      <Divider />

      {/* ── 02 · Why here ───────────────────────────────── */}
      <SubSection index="02" label="Why here">
        <Field
          label="Why Accqui? Why now?"
          helper="Be honest. We read every answer."
          error={errors.about_motivation}
          required
        >
          <VoiceAnswerInput
            value={answers.about_motivation ?? ""}
            onChange={(v) => update("about_motivation", v)}
            rows={6}
            applicantId={props.applicantId}
            questionKey="about_motivation"
            step={2}
          />
        </Field>
      </SubSection>

      <Divider />

      {/* ── 03 · Background ─────────────────────────────── */}
      <SubSection index="03" label="Background">
        <Field label="Have you worked at, or started, a startup before?">
          <YesNoField
            value={answers.about_startup ?? ""}
            onChange={(v) => update("about_startup", v)}
          />
        </Field>

        {/* Conditional follow-up — revealed with fade+slide when "yes" is selected. */}
        <AnimatePresence>
          {startedAtStartup && (
            <motion.div {...FADE_SLIDE}>
              <Field label="Tell us about it.">
                <VoiceAnswerInput
                  value={answers.about_startup_detail ?? ""}
                  onChange={(v) => update("about_startup_detail", v)}
                  rows={6}
                  applicantId={props.applicantId}
                  questionKey="about_startup_detail"
                  step={2}
                />
              </Field>
            </motion.div>
          )}
        </AnimatePresence>
      </SubSection>
    </StepShell>
  );
}
