"use client";

import { STEP_TITLES } from "./steps";

export function StepProgress({
  currentStep,
  onJump,
}: {
  currentStep: number;
  onJump: (step: number) => void;
}) {
  return (
    <nav
      aria-label="Application progress"
      className="sticky top-0 z-40"
      style={{ borderBottom: "1px solid var(--line)", background: "var(--paper)" }}
    >
      <div className="max-w-5xl mx-auto px-6 py-4">
        <ol className="flex items-center gap-1 md:gap-2 overflow-x-auto">
          {STEP_TITLES.map((title, idx) => {
            const num = idx + 1;
            const active = num === currentStep;
            const completed = num < currentStep;
            return (
              <li key={num} className="flex items-center gap-1 md:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => completed && onJump(num)}
                  disabled={!completed}
                  className={`flex items-center gap-2 px-3 py-2 text-[10px] md:text-xs font-bold uppercase tracking-[0.14em] transition-colors rounded-full ${
                    active
                      ? "bg-[var(--ink)] text-[var(--paper)]"
                      : completed
                        ? "text-[var(--ink)] hover:bg-[var(--paper-2)] cursor-pointer"
                        : "text-[var(--muted)]"
                  }`}
                  aria-current={active ? "step" : undefined}
                >
                  <span
                    className={`w-5 h-5 flex items-center justify-center border-2 rounded-full text-[10px] ${
                      active || completed
                        ? "border-[var(--ink)]"
                        : "border-[var(--muted)]"
                    } ${active ? "bg-[var(--paper)] text-[var(--ink)]" : completed ? "bg-[var(--ink)] text-[var(--paper)]" : ""}`}
                  >
                    {completed ? "✓" : num}
                  </span>
                  <span className="hidden md:inline">{title}</span>
                </button>
                {num < STEP_TITLES.length && (
                  <span
                    className="hidden md:block w-6 h-[2px]"
                    style={{ background: completed ? "var(--ink)" : "var(--line)" }}
                  />
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </nav>
  );
}
