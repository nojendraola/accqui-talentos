// mockProvider.ts — SERVER-ONLY mock transcription provider.
//
// NEVER import this file in a client component.
// Intended for development and CI — exercises the route without real API keys.

import type { TranscriptionResult } from "../types";

/**
 * Return a deterministic placeholder transcript.
 * Useful for testing the /api/voice/transcribe route end-to-end in development
 * without requiring a real voice provider to be configured.
 *
 * The function accepts the audio buffer so the signature matches wisprProvider —
 * the buffer is not read (there is nothing to transcribe).
 */
export async function transcribeWithMock(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _audio: ArrayBuffer | Buffer
): Promise<TranscriptionResult> {
  return {
    transcript:
      "[mock transcript — configure a voice provider to enable server-side transcription]",
    provider: "mock",
    // No confidence score for a mock response.
  };
}
