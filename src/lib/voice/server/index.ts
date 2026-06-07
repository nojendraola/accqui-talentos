// server/index.ts — SERVER-ONLY entry point for the voice transcription back end.
//
// NEVER import this file in a client component or any browser bundle.
// The route handler (/api/voice/transcribe) imports from here.

import type { VoiceProviderId, TranscriptionResult } from "../types";
import { transcribeWithWispr } from "./wisprProvider";
import { transcribeWithMock } from "./mockProvider";

// ─── Provider resolution ──────────────────────────────────────────────────────

/**
 * Read the active server transcription provider from the environment.
 *
 * Controlled by VOICE_TRANSCRIPTION_PROVIDER (default: "browser").
 *
 * Note: when the value is "browser", the server route should return a 503 —
 * the browser provider transcribes client-side and has no server path.
 */
export function getServerVoiceProvider(): VoiceProviderId {
  const raw = process.env.VOICE_TRANSCRIPTION_PROVIDER?.toLowerCase().trim();
  if (raw === "wispr") return "wispr";
  if (raw === "mock") return "mock";
  // "browser" is the default and is also the explicit fallback for unknown values.
  return "browser";
}

/**
 * Returns true when a server-side transcription provider (wispr or mock) is
 * configured. False when the provider is "browser" (client-side only).
 */
export function isServerTranscriptionConfigured(): boolean {
  const p = getServerVoiceProvider();
  return p === "wispr" || p === "mock";
}

// ─── Transcription dispatch ───────────────────────────────────────────────────

export interface TranscribeOnServerOptions {
  /** MIME type of the audio, forwarded to the provider (e.g. "audio/webm;codecs=opus"). */
  mimeType?: string;
}

/**
 * Dispatch audio to the configured server-side transcription provider.
 *
 * @throws {Error} when the active provider is "browser" (no server path exists).
 * @throws {Error} when the wispr provider is not yet configured (missing keys).
 */
export async function transcribeOnServer(
  audio: ArrayBuffer | Buffer,
  opts?: TranscribeOnServerOptions
): Promise<TranscriptionResult> {
  const provider = getServerVoiceProvider();

  if (provider === "browser") {
    throw new Error(
      "Browser provider transcribes client-side; no server transcription needed. " +
        "Set VOICE_TRANSCRIPTION_PROVIDER to 'wispr' or 'mock' to enable server transcription."
    );
  }

  if (provider === "wispr") {
    return transcribeWithWispr(audio, { mimeType: opts?.mimeType });
  }

  if (provider === "mock") {
    return transcribeWithMock(audio);
  }

  // Exhaustiveness guard — TypeScript narrows VoiceProviderId to never here.
  // Cast to string for the error message since we've handled every known case.
  const _exhaustive: never = provider;
  throw new Error(`Unknown voice provider: ${String(_exhaustive)}`);
}
