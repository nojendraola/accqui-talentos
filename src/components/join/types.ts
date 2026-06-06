// Shared contract for every application step (Steps 2–6).
// Step 1 (Basic Info) is special — it writes to the `applicants` table
// columns directly. Steps 2–6 write key/value answers to candidate_answers
// via the useApplicationAnswers hook.

export type SaveStatus = "idle" | "saving" | "saved" | "error";

// A flat map of question_key -> serialised answer.
// Simple values are stored as-is; arrays/objects are JSON.stringify'd.
export type AnswerMap = Record<string, string>;

export interface StepProps {
  /** The draft applicant row id. Always present (Step 1 created it). */
  applicantId: string;
  /** Current answers for this applicant (all steps). */
  answers: AnswerMap;
  /** Set one answer. Triggers debounced autosave in the hook. */
  setAnswer: (key: string, value: string) => void;
  /** Advance to the next step. */
  onNext: () => void;
  /** Go back one step. */
  onBack: () => void;
  /** Autosave status, for the SaveIndicator. */
  saving: SaveStatus;
}

// Helpers for (de)serialising array answers (multi-select questions).
export function readArray(value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return value ? [value] : [];
  }
}

export function writeArray(values: string[]): string {
  return JSON.stringify(values);
}
