// voiceTranscriptionService.ts — CLIENT-SAFE orchestrator for voice transcription.
//
// Composes AudioRecorder + BrowserSpeechRecognizer and exposes the unified API
// that VoiceAnswerInput (and future components) will consume.
//
// IMPORTANT: this file MUST remain safe to import in a "use client" component.
//   - No server-only imports (no process.env, no fs, no @/lib/supabase/server)
//   - No API secrets
//   - Browser globals are accessed lazily (guarded by typeof window checks)

import { AudioRecorder } from "./recorder";
import { BrowserSpeechRecognizer } from "./browserSpeech";
import {
  insertTranscript,
  VOICE_MAX_DURATION_SECONDS,
  type VoiceProviderId,
  type VoiceProviderStatus,
  type TranscriptionResult,
  type InterimHandler,
  type FinalHandler,
  type ErrorHandler,
} from "../types";

export { insertTranscript, VOICE_MAX_DURATION_SECONDS };

// ─── Error type ───────────────────────────────────────────────────────────────

export interface VoiceServiceError {
  code: string;
  message: string;
}

// ─── Options ─────────────────────────────────────────────────────────────────

export interface VoiceTranscriptionServiceOptions {
  /**
   * Which provider to use.
   *   "browser" — live dictation via Web Speech API (default; no server key needed).
   *   "wispr"   — server-side via Wispr (POST to /api/voice/transcribe).
   *   "mock"    — server-side mock; useful for dev without real credentials.
   */
  provider?: VoiceProviderId;
}

export interface LiveDictationOptions {
  /** BCP 47 language tag, e.g. "en-GB" (default), "en-US". */
  lang?: string;
  onInterim: InterimHandler;
  onFinal: FinalHandler;
  onError: ErrorHandler;
}

// ─── Service class ────────────────────────────────────────────────────────────

export class VoiceTranscriptionService {
  private readonly provider: VoiceProviderId;
  private readonly recorder: AudioRecorder;
  private readonly speechRecognizer: BrowserSpeechRecognizer;

  constructor(opts: VoiceTranscriptionServiceOptions = {}) {
    this.provider = opts.provider ?? "browser";
    this.recorder = new AudioRecorder();
    this.speechRecognizer = new BrowserSpeechRecognizer();
  }

  // ── Permission ─────────────────────────────────────────────────────────

  /**
   * Request microphone permission from the user.
   * Returns true if granted, false if denied or if we're not in a browser.
   */
  async requestMicrophonePermission(): Promise<boolean> {
    if (typeof window === "undefined") return false;
    return this.recorder.requestPermission();
  }

  // ── Recording (AudioRecorder wrapper) ──────────────────────────────────

  /**
   * Start audio recording via MediaRecorder.
   * For the "browser" provider this captures audio that can later be sent to a
   * server provider if needed (e.g. user switches provider mid-session).
   * For "wispr"/"mock", use this + stopRecording() then transcribeAudio(blob).
   */
  async startRecording(): Promise<void> {
    await this.recorder.start();
  }

  /** Pause an active recording. No-op if not recording. */
  pauseRecording(): void {
    this.recorder.pause();
  }

  /** Resume a paused recording. No-op if not paused. */
  resumeRecording(): void {
    this.recorder.resume();
  }

  /**
   * Stop recording and return the captured audio Blob.
   * For server providers (wispr/mock), pass the returned blob to transcribeAudio().
   */
  async stopRecording(): Promise<Blob> {
    return this.recorder.stop();
  }

  /**
   * Total elapsed recording time in milliseconds (paused intervals excluded).
   * Safe to poll via setInterval in a component.
   */
  get recordingDurationMs(): number {
    return this.recorder.durationMs;
  }

  // ── Live dictation (browser provider only) ─────────────────────────────

  /**
   * Start live speech-to-text dictation using the browser's Web Speech API.
   *
   * Component wiring:
   *   - onInterim: display the in-progress text as a preview (e.g. italic in a
   *     textarea) — it is NOT the final answer yet.
   *   - onFinal: call insertTranscript(existingAnswer, result.transcript) and
   *     write the result to answer state via props.setAnswer().
   *   - onError: show a non-blocking inline error; typing must remain available.
   *
   * Only meaningful when this.provider === "browser". Emits an error via onError
   * when called for other providers so the component can degrade gracefully.
   */
  startLiveDictation(opts: LiveDictationOptions): void {
    if (this.provider !== "browser") {
      opts.onError({
        code: "wrong-provider",
        message:
          "Live dictation is only available with the browser voice provider.",
      });
      return;
    }
    this.speechRecognizer.start({
      lang: opts.lang,
      onInterim: opts.onInterim,
      onFinal: opts.onFinal,
      onError: opts.onError,
    });
  }

  /**
   * Gracefully stop live dictation. The current utterance will be finalised
   * before the recogniser shuts down.
   */
  stopLiveDictation(): void {
    this.speechRecognizer.stop();
  }

  /**
   * Immediately cancel live dictation without finalising the current utterance.
   */
  abortLiveDictation(): void {
    this.speechRecognizer.abort();
  }

  // ── Server transcription (wispr / mock providers) ─────────────────────

  /**
   * POST an audio blob to the server transcription route (/api/voice/transcribe)
   * and return a TranscriptionResult.
   *
   * Only call this for "wispr" or "mock" providers — the "browser" provider
   * transcribes client-side via startLiveDictation().
   *
   * Throws a VoiceServiceError on HTTP errors or unexpected responses.
   */
  async transcribeAudio(blob: Blob): Promise<TranscriptionResult> {
    if (this.provider === "browser") {
      throw this.makeError(
        "wrong-provider",
        "The browser provider transcribes live via the Web Speech API — call startLiveDictation() instead."
      );
    }

    const form = new FormData();
    form.append("audio", blob, `recording.${mimeToExt(blob.type)}`);
    form.append("provider", this.provider);

    let response: Response;
    try {
      response = await fetch("/api/voice/transcribe", {
        method: "POST",
        body: form,
      });
    } catch {
      throw this.makeError(
        "network-error",
        "We couldn't reach the transcription service. Check your connection and try again."
      );
    }

    if (!response.ok) {
      let errorMsg = `Transcription failed (HTTP ${response.status}).`;
      try {
        const body = (await response.json()) as { error?: string };
        if (body.error) errorMsg = body.error;
      } catch {
        // JSON parse failed — use the generic message above.
      }
      throw this.makeError(`http-${response.status}`, errorMsg);
    }

    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw this.makeError(
        "invalid-response",
        "The transcription service returned an unexpected response."
      );
    }

    // Validate the response shape defensively before returning.
    if (!isTranscriptionResult(result)) {
      throw this.makeError(
        "invalid-response",
        "The transcription service returned an unexpected response."
      );
    }

    return result;
  }

  // ── Provider status ────────────────────────────────────────────────────

  /**
   * Report whether the current provider is supported in this environment.
   * Components should call this on mount to decide whether to show the voice UI.
   */
  getProviderStatus(): VoiceProviderStatus {
    if (typeof window === "undefined") {
      // Server-rendering context — no browser APIs available.
      return {
        provider: this.provider,
        supported: false,
        reason: "Voice input is not available during server rendering.",
      };
    }

    if (this.provider === "browser") {
      if (!BrowserSpeechRecognizer.isSupported()) {
        return {
          provider: "browser",
          supported: false,
          reason:
            "Your browser doesn't support voice input; please type your answer.",
        };
      }
      return { provider: "browser", supported: true };
    }

    // wispr / mock — support depends on AudioRecorder (for blob capture) and
    // the server route being reachable; we can only check the recorder here.
    if (!AudioRecorder.isSupported()) {
      return {
        provider: this.provider,
        supported: false,
        reason:
          "Your browser doesn't support audio recording. Please type your answer instead.",
      };
    }

    return { provider: this.provider, supported: true };
  }

  // ── Cleanup ────────────────────────────────────────────────────────────

  /**
   * Stop the recogniser and release microphone resources.
   * Call this in the component's cleanup (useEffect return / onUnmount).
   */
  cleanupAudio(): void {
    this.speechRecognizer.abort();
    this.recorder.cleanup();
  }

  // ── Private helpers ────────────────────────────────────────────────────

  private makeError(code: string, message: string): VoiceServiceError {
    return { code, message };
  }
}

// ─── Module-level helpers ─────────────────────────────────────────────────────

/** Map a MIME type string to a file extension for FormData filename hints. */
function mimeToExt(mime: string): string {
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("ogg")) return "ogg";
  return "webm";
}

/**
 * Type guard: verify that an unknown server response has the TranscriptionResult shape.
 * Avoids `any` — we narrow with explicit property checks.
 */
function isTranscriptionResult(v: unknown): v is TranscriptionResult {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj["transcript"] === "string" &&
    typeof obj["provider"] === "string" &&
    (obj["confidence"] === undefined || typeof obj["confidence"] === "number")
  );
}
