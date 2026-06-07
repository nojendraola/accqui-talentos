// browserSpeech.ts — BrowserSpeechRecognizer wrapping the Web Speech API.
//
// CLIENT-ONLY: references `window` globals. Never import in server code.
// Ambient type declarations for SpeechRecognition live in ./speech-recognition.d.ts
// (merged globally by the compiler) so strict mode is satisfied without `any`.

import type { InterimHandler, FinalHandler, ErrorHandler } from "../types";

// ─── Browser compatibility resolution ────────────────────────────────────────

/**
 * Return a SpeechRecognition instance if available in this browser, or null.
 *
 * We access via `window` rather than bare global references so that:
 *  1. TypeScript is satisfied by the Window augmentations in speech-recognition.d.ts.
 *  2. The module can be imported during server rendering without throwing —
 *     the constructor check is deferred to call time.
 */
function createSpeechRecognition(): SpeechRecognition | null {
  if (typeof window === "undefined") return null;
  // Standard spec (Chrome 33+, Edge 79+)
  const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (!Ctor) return null;
  return new Ctor();
}

// ─── Options ─────────────────────────────────────────────────────────────────

export interface StartOptions {
  /** BCP 47 language tag, e.g. "en-GB" (default), "en-US". */
  lang?: string;
  /** Called repeatedly with partial results while the user is still speaking. */
  onInterim: InterimHandler;
  /** Called once per utterance with the committed final result. */
  onFinal: FinalHandler;
  /** Called on recognition errors. */
  onError: ErrorHandler;
}

// ─── Recognizer class ─────────────────────────────────────────────────────────

export class BrowserSpeechRecognizer {
  private recognition: SpeechRecognition | null = null;

  // ── Static capability check ─────────────────────────────────────────────

  /** Returns true if the Web Speech API is available in this browser. */
  static isSupported(): boolean {
    if (typeof window === "undefined") return false;
    return !!(window.SpeechRecognition ?? window.webkitSpeechRecognition);
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────

  /**
   * Begin continuous, live speech recognition.
   *
   * @param opts - Language, and the three event callbacks (interim, final, error).
   *
   * The recogniser runs in `continuous` mode with `interimResults` enabled so
   * interim callbacks fire as the user speaks and final callbacks fire at each
   * natural pause or sentence boundary.
   */
  start(opts: StartOptions): void {
    const rec = createSpeechRecognition();
    if (!rec) {
      opts.onError({
        code: "not-supported",
        message:
          "Your browser doesn't support voice input; please type your answer.",
      });
      return;
    }

    // Abort any previous session before starting a new one.
    this.abort();

    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = opts.lang ?? "en-GB";
    rec.maxAlternatives = 1;

    rec.onresult = (ev: SpeechRecognitionEvent) => {
      // Accumulate all results from resultIndex onward.
      let interimText = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const result = ev.results[i];
        const text = result[0].transcript;
        if (result.isFinal) {
          const confidence = result[0].confidence;
          opts.onFinal({
            transcript: text,
            // confidence is 0 for some browsers even on final results;
            // only attach when the value is a meaningful non-zero number.
            confidence: confidence > 0 ? confidence : undefined,
            provider: "browser",
          });
        } else {
          interimText += text;
        }
      }
      if (interimText) {
        opts.onInterim(interimText);
      }
    };

    rec.onerror = (ev: SpeechRecognitionErrorEvent) => {
      opts.onError({
        code: ev.error,
        message: friendlyErrorMessage(ev.error),
      });
    };

    // onend fires on silence/timeout in continuous mode; we leave the
    // reference intact so callers can still call stop()/abort() cleanly.
    rec.onend = () => {
      /* intentionally empty — see comment above */
    };

    this.recognition = rec;
    rec.start();
  }

  /**
   * Gracefully stop recognition — the current utterance will be finalised
   * before the recogniser shuts down.
   */
  stop(): void {
    if (this.recognition) {
      this.recognition.stop();
      this.recognition = null;
    }
  }

  /**
   * Immediately cancel recognition without waiting for the current utterance
   * to be finalised. No further onresult events will fire.
   */
  abort(): void {
    if (this.recognition) {
      this.recognition.abort();
      this.recognition = null;
    }
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Convert the Web Speech API's error code string into a calm, human-readable
 * message (British spelling, non-technical) for display.
 */
function friendlyErrorMessage(code: string): string {
  switch (code) {
    case "not-allowed":
    case "permission-denied":
      return "Microphone access was denied. Please allow microphone use and try again.";
    case "no-speech":
      return "We didn't catch anything — please speak clearly and try again.";
    case "audio-capture":
      return "We couldn't access your microphone. Check it's connected and not in use by another app.";
    case "network":
      return "A network error interrupted the voice input. Check your connection and try again.";
    case "aborted":
      return "Voice input was stopped.";
    case "language-not-supported":
      return "The selected language isn't supported for voice input on this device.";
    case "service-not-allowed":
      return "Voice input isn't available in this context. Please type your answer instead.";
    default:
      return "Voice input encountered an unexpected problem. You can type your answer instead.";
  }
}
