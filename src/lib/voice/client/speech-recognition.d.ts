// speech-recognition.d.ts
// Ambient declarations for the Web Speech API surface NOT included in
// TypeScript's DOM lib. This file has no exports — it is a global declaration
// file merged into the compilation automatically via tsconfig "include".
//
// Scope: only the members consumed by BrowserSpeechRecognizer are declared.
// We do not redeclare what lib.dom.d.ts already provides (SpeechRecognitionResult,
// SpeechRecognitionResultList, SpeechRecognitionAlternative).

// SpeechRecognitionEvent — fired on recognition results.
// lib.dom.d.ts does not include this interface.
interface SpeechRecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultList;
}

// SpeechRecognitionErrorEvent — fired when recognition encounters an error.
// lib.dom.d.ts does not include this interface.
interface SpeechRecognitionErrorEvent extends Event {
  /** One of the spec's error code strings, e.g. "not-allowed", "no-speech". */
  readonly error: string;
  readonly message: string;
}

// The SpeechRecognition interface itself is absent from lib.dom.d.ts.
// We declare only the members we read or set.
interface SpeechRecognition extends EventTarget {
  // Configuration — must be set before start().
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;

  // Lifecycle methods.
  start(): void;
  stop(): void;
  abort(): void;

  // Event handler properties.
  onresult: ((this: SpeechRecognition, ev: SpeechRecognitionEvent) => void) | null;
  onerror: ((this: SpeechRecognition, ev: SpeechRecognitionErrorEvent) => void) | null;
  onend: ((this: SpeechRecognition, ev: Event) => void) | null;
  onstart: ((this: SpeechRecognition, ev: Event) => void) | null;
}

// Constructor shape — used to type the window properties below.
interface SpeechRecognitionStatic {
  new (): SpeechRecognition;
}

// Augment the Window interface with both the standard and vendor-prefixed variants.
interface Window {
  /** Standard Web Speech API constructor (Chrome 33+, Edge 79+). */
  SpeechRecognition?: SpeechRecognitionStatic;
  /** Vendor-prefixed variant present in older Chrome builds. */
  webkitSpeechRecognition?: SpeechRecognitionStatic;
}
