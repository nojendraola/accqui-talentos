import type { ImportedTranscript } from "../types";
import { TranscriptImportError } from "../types";

/**
 * Import a transcript from text that has been pasted directly by the user.
 *
 * Normalises the input by:
 *  - Trimming leading / trailing whitespace.
 *  - Collapsing runs of 3 or more consecutive blank lines down to 2
 *    (preserves intentional paragraph breaks without creating huge gaps).
 *
 * Throws `TranscriptImportError("empty", …)` if the result is effectively empty.
 */
export function importManualTranscript(raw: string): ImportedTranscript {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    throw new TranscriptImportError(
      "empty",
      "The pasted text is empty. Please paste the transcript before importing.",
    );
  }

  // Collapse 3+ consecutive blank lines → 2 blank lines.
  const normalised = trimmed.replace(/(\r?\n){3,}/g, "\n\n");

  const wordCount = countWords(normalised);

  if (wordCount === 0) {
    throw new TranscriptImportError(
      "empty",
      "The pasted text contains no readable words.",
    );
  }

  return {
    text: normalised,
    source: "manual",
    wordCount,
  };
}

/** Split on any whitespace sequence and count non-empty tokens. */
function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}
