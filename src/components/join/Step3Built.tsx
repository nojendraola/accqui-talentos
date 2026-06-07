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
      {/* ── 01 · The work ───────────────────────────────── */}
      <SubSection index="01" label="The work">
        <Field
          label="What have you built or made? Tell us about one thing in detail."
          error={errors.built_what}
          required
        >
          <VoiceAnswerInput
            value={answers.built_what ?? ""}
            onChange={(v) => update("built_what", v)}
            rows={7}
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
      </SubSection>

      <Divider />

      {/* ── 02 · Your world ─────────────────────────────── */}
      <SubSection index="02" label="Your world">
        <Field label="Clubs, societies, side projects, communities you've been part of?">
          <VoiceAnswerInput
            value={answers.built_involvement ?? ""}
            onChange={(v) => update("built_involvement", v)}
            rows={5}
            applicantId={props.applicantId}
            questionKey="built_involvement"
            step={3}
          />
        </Field>
      </SubSection>

      <Divider />

      {/* ── 03 · The receipts ───────────────────────────── */}
      <SubSection index="03" label="The receipts">
        <div
          style={{
            background: "var(--card)",
            border: "1px solid var(--line)",
            borderRadius: "20px",
            padding: "clamp(20px, 4vw, 32px)",
            display: "flex",
            flexDirection: "column",
            gap: 24,
          }}
        >
          <p
            style={{
              fontSize: "12px",
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.16em",
              color: "var(--muted)",
              margin: 0,
            }}
          >
            All optional
          </p>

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
        </div>
      </SubSection>
    </StepShell>
  );
}
