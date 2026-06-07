// types.ts — shared voice transcription types.
// No React, no browser globals, no server-only imports — safe to import anywhere.

// ─── Provider identity ────────────────────────────────────────────────────────

export type VoiceProviderId = "browser" | "wispr" | "mock";

// ─── Core result types ────────────────────────────────────────────────────────

export interface TranscriptionResult {
  transcript: string;
  /** Confidence score in [0, 1], when the provider supplies it. */
  confidence?: number;
  provider: VoiceProviderId;
}

export interface VoiceProviderStatus {
  provider: VoiceProviderId;
  supported: boolean;
  /** Human-readable reason when supported is false (British, calm, non-technical). */
  reason?: string;
}

// ─── Callback types ───────────────────────────────────────────────────────────

/** Called repeatedly with partial/in-progress text while the user is speaking. */
export type InterimHandler = (text: string) => void;

/** Called once per utterance with the final, committed transcription result. */
export type FinalHandler = (result: TranscriptionResult) => void;

/** Called when the recogniser or recorder encounters an unrecoverable error. */
export type ErrorHandler = (error: { code: string; message: string }) => void;

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * Client-side default for maximum recording duration in seconds (5 minutes).
 * The server route reads VOICE_MAX_DURATION_SECONDS from the environment and
 * enforces that value authoritatively — this constant is for UI feedback only.
 */
export const VOICE_MAX_DURATION_SECONDS = 300;

// ─── Pure helpers ─────────────────────────────────────────────────────────────

/**
 * Appends a new transcript to existing answer text with smart spacing.
 *
 * Rules:
 * - If existing text is empty, return the trimmed transcript directly.
 * - If the existing text already ends with whitespace, just append.
 * - Otherwise add a single space (within a sentence) or a newline when the
 *   existing text ends with sentence-terminating punctuation (. ! ?).
 * - The first character of the new transcript is capitalised when it is being
 *   appended after sentence-ending punctuation or at the start of empty text,
 *   leaving mid-sentence continuations in their original case.
 *
 * Pure, no side effects, fully unit-testable.
 */
export function insertTranscript(existingText: string, transcript: string): string {
  const trimmedTranscript = transcript.trim();
  if (!trimmedTranscript) return existingText;

  const trimmedExisting = existingText.trimEnd();
  if (!trimmedExisting) {
    // Empty canvas — capitalise the first character.
    return capitaliseFirst(trimmedTranscript);
  }

  const lastChar = trimmedExisting.slice(-1);
  const isSentenceEnd = lastChar === "." || lastChar === "!" || lastChar === "?";

  if (isSentenceEnd) {
    // New sentence — add a newline and capitalise.
    return `${trimmedExisting}\n${capitaliseFirst(trimmedTranscript)}`;
  }

  // Continuation within a sentence — add a single space, preserve case.
  return `${trimmedExisting} ${trimmedTranscript}`;
}

/** Capitalise the first Unicode character of a string without mutating the rest. */
function capitaliseFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
