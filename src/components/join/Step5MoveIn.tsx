"use client";

// Step 5 — Move-in & moving on.
// Renders four research sections in sequence on a single step:
// Viewing Experience, Move-In Evidence, Deposit Protection, Product Discovery.
// Each section gets a small sub-heading; questions map over their canonical
// definitions (never hardcoding prompt text).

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

// Reduced-motion guard for conditional follow-up reveals.
const FADE_SLIDE = {
  initial: { opacity: 0, y: -8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: { duration: 0.25, ease: easeOut },
};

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

  // Section-specific logic for yes/no-gated follow-ups.
  // property_matched_listing: reveal issues_after_moving when "no".
  const propertyMismatched = answers["property_matched_listing"] === "no";
  // took_photos_videos: reveal capture_tool / storage_location / needed_later / easy_to_find when "yes".
  const tookPhotos = answers["took_photos_videos"] === "yes";
  // unfair_deduction: reveal deduction_reason / had_evidence / challenge_successful when "yes".
  const hadUnfairDeduction = answers["unfair_deduction"] === "yes";

  // VIEWING_EXPERIENCE questions:
  //   0: viewing_info_wanted (textarea)
  //   1: property_matched_listing (yes-no)
  //   2: issues_after_moving (textarea, optional — conditional on "no")
  //
  // MOVE_IN_EVIDENCE questions:
  //   0: took_photos_videos (yes-no)
  //   1: capture_tool (single-select, optional)
  //   2: storage_location (text, optional)
  //   3: needed_later (yes-no, optional)
  //   4: easy_to_find (yes-no, optional)
  //
  // DEPOSIT_PROTECTION questions:
  //   0: unfair_deduction (yes-no)
  //   1: deduction_reason (textarea, optional)
  //   2: had_evidence (yes-no, optional)
  //   3: challenge_successful (yes-no, optional)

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
      {SECTIONS.map((section, sectionIndex) => {
        const isViewing    = section.id === "viewing-experience";
        const isMoveIn     = section.id === "move-in-evidence";
        const isDeposit    = section.id === "deposit-protection";
        const isDiscovery  = section.id === "product-discovery";

        const eyebrowIndex = String(sectionIndex + 1).padStart(2, "0");

        return (
          <section
            key={section.id}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 28,
            }}
          >
            {/* Divider above every section except the first */}
            {sectionIndex > 0 && (
              <hr
                style={{
                  border: "none",
                  borderTop: "1px solid var(--line)",
                  margin: "4px 0 4px",
                }}
              />
            )}

            {/* Section eyebrow + heading */}
            <div>
              <p
                style={{
                  fontSize: "11px",
                  fontWeight: 800,
                  textTransform: "uppercase",
                  letterSpacing: "0.22em",
                  color: "var(--brand-rust, var(--coral))",
                  margin: "0 0 10px",
                  userSelect: "none",
                }}
              >
                {eyebrowIndex} · {section.title}
              </p>
              {section.description && (
                <p
                  style={{
                    fontSize: "15px",
                    lineHeight: 1.55,
                    color: "var(--muted)",
                    margin: 0,
                  }}
                >
                  {section.description}
                </p>
              )}
            </div>

            {/* — Viewing Experience — */}
            {isViewing && (
              <>
                {renderQuestion(section.questions[0])}
                {renderQuestion(section.questions[1])}
                <AnimatePresence>
                  {propertyMismatched && (
                    <motion.div {...FADE_SLIDE}>
                      {renderQuestion(section.questions[2])}
                    </motion.div>
                  )}
                </AnimatePresence>
              </>
            )}

            {/* — Move-In Evidence — */}
            {isMoveIn && (
              <>
                {renderQuestion(section.questions[0])}
                <AnimatePresence>
                  {tookPhotos && (
                    <motion.div
                      {...FADE_SLIDE}
                      style={{ display: "flex", flexDirection: "column", gap: 28 }}
                    >
                      {section.questions.slice(1).map(renderQuestion)}
                    </motion.div>
                  )}
                </AnimatePresence>
              </>
            )}

            {/* — Deposit Protection — */}
            {isDeposit && (
              <>
                {renderQuestion(section.questions[0])}
                <AnimatePresence>
                  {hadUnfairDeduction && (
                    <motion.div
                      {...FADE_SLIDE}
                      style={{ display: "flex", flexDirection: "column", gap: 28 }}
                    >
                      {section.questions.slice(1).map(renderQuestion)}
                    </motion.div>
                  )}
                </AnimatePresence>
              </>
            )}

            {/* — Product Discovery (and any future section without conditional logic) — */}
            {isDiscovery && section.questions.map(renderQuestion)}
          </section>
        );
      })}
    </StepShell>
  );
}
