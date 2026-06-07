"use client";

import { motion, useReducedMotion } from "motion/react";
import { STEP_TITLES } from "./steps";

export function StepProgress({
  currentStep,
  onJump,
}: {
  currentStep: number;
  onJump: (step: number) => void;
}) {
  const totalSteps = STEP_TITLES.length;
  const pct = ((currentStep - 1) / (totalSteps - 1)) * 100;
  const reducedMotion = useReducedMotion();
  const currentTitle = STEP_TITLES[currentStep - 1];

  return (
    <nav
      aria-label="Application progress"
      className="play-progress"
    >
      {/* ── Thin progress track at the very top ─────────────────────────── */}
      <div className="play-progress__track" aria-hidden="true">
        <motion.div
          className="play-progress__fill"
          initial={false}
          animate={{ width: `${pct}%` }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : { duration: 0.4, ease: [0.4, 0, 0.2, 1] }
          }
        />
      </div>

      {/* ── Step name row ────────────────────────────────────────────────── */}
      <div className="play-progress__row max-w-5xl mx-auto px-6">
        {/* Desktop: clickable completed steps + current label */}
        <ol className="play-progress__steps" aria-label="Steps">
          {STEP_TITLES.map((title, idx) => {
            const num = idx + 1;
            const active = num === currentStep;
            const completed = num < currentStep;

            if (completed) {
              return (
                <li key={num} className="play-progress__item play-progress__item--completed">
                  <button
                    type="button"
                    onClick={() => onJump(num)}
                    className="play-progress__step-btn"
                    aria-label={`Go back to step ${num}: ${title}`}
                  >
                    {title}
                  </button>
                  <span className="play-progress__sep" aria-hidden="true">/</span>
                </li>
              );
            }

            if (active) {
              return (
                <li
                  key={num}
                  className="play-progress__item play-progress__item--active"
                  aria-current="step"
                >
                  <span className="play-progress__current-label">{title}</span>
                </li>
              );
            }

            return null;
          })}
        </ol>

        {/* Right side: position indicator */}
        <span className="play-progress__position" aria-hidden="true">
          {/* Mobile: compact pill */}
          <span className="play-progress__pill">
            {currentStep}/{totalSteps}
          </span>
          {/* Desktop: full text */}
          <span className="play-progress__position-text">
            Step {currentStep} of {totalSteps}
            <span className="play-progress__position-name"> · {currentTitle}</span>
          </span>
        </span>
      </div>
    </nav>
  );
}
