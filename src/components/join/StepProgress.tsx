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
      className="border-b-[3px] border-[var(--brand-ink)] bg-[var(--brand-paper)] sticky top-0 z-40"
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
                  className={`flex items-center gap-2 px-3 py-2 text-[10px] md:text-xs font-bold uppercase tracking-[0.14em] transition-colors ${
                    active
                      ? "bg-[var(--brand-ink)] text-[var(--brand-cream)]"
                      : completed
                        ? "text-[var(--brand-ink)] hover:bg-[var(--brand-ochre)]/30 cursor-pointer"
                        : "text-[var(--brand-gray)]"
                  }`}
                  aria-current={active ? "step" : undefined}
                >
                  <span
                    className={`w-5 h-5 flex items-center justify-center border-2 ${
                      active || completed
                        ? "border-[var(--brand-ink)]"
                        : "border-[var(--brand-gray)]/50"
                    } ${active ? "bg-[var(--brand-cream)] text-[var(--brand-ink)]" : completed ? "bg-[var(--brand-ink)] text-[var(--brand-cream)]" : ""}`}
                  >
                    {completed ? "✓" : num}
                  </span>
                  <span className="hidden md:inline">{title}</span>
                </button>
                {num < STEP_TITLES.length && (
                  <span
                    className={`hidden md:block w-6 h-[2px] ${
                      completed ? "bg-[var(--brand-ink)]" : "bg-[var(--brand-gray)]/30"
                    }`}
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
