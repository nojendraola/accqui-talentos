// wisprProvider.ts — SERVER-ONLY Wispr transcription stub.
//
// NEVER import this file in a client component or any file without "use server".
// Secrets (WISPR_API_KEY) live here and never reach the browser.

import type { TranscriptionResult } from "../types";

export interface WisprTranscribeOptions {
  /** MIME type of the audio (e.g. "audio/webm;codecs=opus", "audio/mp4"). */
  mimeType?: string;
}

/**
 * Transcribe audio using the Wispr API.
 *
 * Reads WISPR_API_KEY and WISPR_API_URL from the environment.
 * Throws immediately when the key is absent — the route handler should catch
 * this and return a 503 with a generic user-facing message.
 *
 * IMPLEMENTATION STATUS: stub only.
 * No public Wispr transcription API documentation was available at the time
 * this module was written. The function signature is stable — fill in the body
 * once credentials and docs are provided.
 */
export async function transcribeWithWispr(
  audio: ArrayBuffer | Buffer,
  opts?: WisprTranscribeOptions
): Promise<TranscriptionResult> {
  const apiKey = process.env.WISPR_API_KEY;
  const apiUrl = process.env.WISPR_API_URL;

  if (!apiKey) {
    throw new Error(
      "Wispr transcription is not configured yet. Set WISPR_API_KEY in your environment."
    );
  }

  if (!apiUrl) {
    throw new Error(
      "Wispr transcription is not configured yet. Set WISPR_API_URL in your environment."
    );
  }

  // TODO(wispr): integrate the official Wispr transcription API once docs/keys are provided.
  // Do not guess the endpoint/shape.
  //
  // Placeholder implementation outline (fill in once docs are available):
  //
  //   const form = new FormData();
  //   form.append("file", new Blob([audio], { type: opts?.mimeType ?? "audio/webm" }), "audio.webm");
  //   // ... add any required fields per the Wispr API spec ...
  //
  //   const response = await fetch(`${apiUrl}/transcribe`, {
  //     method: "POST",
  //     headers: { Authorization: `Bearer ${apiKey}` },
  //     body: form,
  //   });
  //
  //   if (!response.ok) {
  //     throw new Error(`Wispr API error: ${response.status}`);
  //   }
  //
  //   const data = await response.json();
  //   return {
  //     transcript: data.text,          // adjust to actual response shape
  //     confidence: data.confidence,    // adjust to actual response shape
  //     provider: "wispr",
  //   };

  // Suppress "unused variable" warnings on opts until the implementation is filled in.
  void opts;
  void audio;

  throw new Error(
    "Wispr transcription is not configured yet. See the TODO in wisprProvider.ts."
  );
}
