// recorder.ts — AudioRecorder wrapping the browser MediaRecorder API.
//
// This is a plain TypeScript class (no React, no state).
// It must only be instantiated in browser contexts — guard call sites accordingly.
// Pattern mirrors src/components/join/MediaCapture.tsx's proven MIME-fallback chain.

// MIME fallback chain: Opus-in-WebM (Chrome/Firefox) → plain WebM → MP4 (Safari/iOS).
// We probe via MediaRecorder.isTypeSupported before committing to a type.
const AUDIO_MIME_CANDIDATES: ReadonlyArray<string> = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
];

/** Pick the first MIME type the current browser can encode. */
function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return AUDIO_MIME_CANDIDATES.find((c) => MediaRecorder.isTypeSupported(c));
}

/** Map a recorder MIME type to a file extension for storage paths. */
export function extForAudioMime(mime: string): string {
  if (mime.includes("mp4")) return "mp4";
  return "webm"; // WebM covers both audio/webm variants
}

export class AudioRecorder {
  // ── State ────────────────────────────────────────────────────────────────
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private recordedBlob: Blob | null = null;
  private selectedMime = "";

  private startTimestamp = 0;
  private pausedAt = 0;
  private accumulatedMs = 0; // total ms while unpaused

  // ── Static capability check ───────────────────────────────────────────────

  /** Returns true if the browser supports MediaRecorder with at least one audio codec. */
  static isSupported(): boolean {
    return typeof MediaRecorder !== "undefined" && pickMimeType() !== undefined;
  }

  // ── Permission ───────────────────────────────────────────────────────────

  /**
   * Request microphone permission from the user.
   * Acquires a temporary stream purely for the permission prompt, then releases
   * it immediately — the real stream is opened in `start()`.
   */
  async requestPermission(): Promise<boolean> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      return true;
    } catch {
      return false;
    }
  }

  // ── Recording lifecycle ───────────────────────────────────────────────────

  /** Open the microphone and begin recording. Throws if unsupported or permission denied. */
  async start(): Promise<void> {
    if (this.recorder) {
      throw new Error("AudioRecorder: already recording — call stop() first.");
    }

    const mimeType = pickMimeType();
    if (!mimeType) {
      throw new Error(
        "AudioRecorder: your browser doesn't support audio recording. Please type your answer instead."
      );
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.stream = stream;
    this.selectedMime = mimeType;
    this.chunks = [];
    this.recordedBlob = null;

    const recorder = new MediaRecorder(stream, { mimeType });

    recorder.ondataavailable = (e: BlobEvent) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };

    this.recorder = recorder;
    this.startTimestamp = Date.now();
    this.accumulatedMs = 0;
    this.pausedAt = 0;

    recorder.start();
  }

  /** Pause an active recording. No-op if not currently recording. */
  pause(): void {
    if (this.recorder?.state === "recording") {
      this.recorder.pause();
      this.pausedAt = Date.now();
      this.accumulatedMs += this.pausedAt - this.startTimestamp;
    }
  }

  /** Resume a paused recording. No-op if not paused. */
  resume(): void {
    if (this.recorder?.state === "paused") {
      this.startTimestamp = Date.now();
      this.pausedAt = 0;
      this.recorder.resume();
    }
  }

  /**
   * Stop recording and return the captured audio as a Blob.
   * Resolves once the MediaRecorder's `onstop` fires and the blob is assembled.
   */
  async stop(): Promise<Blob> {
    return new Promise<Blob>((resolve, reject) => {
      const recorder = this.recorder;
      if (!recorder || recorder.state === "inactive") {
        reject(new Error("AudioRecorder: no active recording to stop."));
        return;
      }

      // Accumulate the final chunk of elapsed time before stopping.
      if (recorder.state === "recording") {
        this.accumulatedMs += Date.now() - this.startTimestamp;
      } else if (recorder.state === "paused" && this.pausedAt > 0) {
        // Already accumulated up to pausedAt; no additional time.
      }

      recorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: this.selectedMime });
        this.recordedBlob = blob;
        // Release the mic stream now that recording is complete.
        this.releaseStream();
        resolve(blob);
      };

      // ondataavailable fires one last time as part of stop(); set a small
      // timeslice to ensure we collect any buffered data.
      try {
        recorder.requestData();
      } catch {
        // requestData() may throw if the recorder is in a transitional state.
        // Safe to ignore — onstop will still fire.
      }

      recorder.stop();
    });
  }

  // ── Elapsed duration ──────────────────────────────────────────────────────

  /**
   * Total elapsed recording time in milliseconds (excludes paused intervals).
   * Safe to poll from a UI timer (e.g. setInterval in a component).
   */
  get durationMs(): number {
    if (!this.recorder || this.recorder.state === "inactive") {
      return this.accumulatedMs;
    }
    if (this.recorder.state === "paused") {
      return this.accumulatedMs; // paused — no new time accumulating
    }
    // Currently recording — add live elapsed since last (re)start.
    return this.accumulatedMs + (Date.now() - this.startTimestamp);
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────

  /** Release all resources: stop mic tracks, discard chunks and the recorded blob. */
  cleanup(): void {
    if (this.recorder && this.recorder.state !== "inactive") {
      try {
        this.recorder.stop();
      } catch {
        // Ignore — we're cleaning up regardless.
      }
    }
    this.recorder = null;
    this.releaseStream();
    this.chunks = [];
    this.recordedBlob = null;
    this.accumulatedMs = 0;
    this.startTimestamp = 0;
    this.pausedAt = 0;
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  /** Returns the most recently recorded blob, or null if none exists yet. */
  get blob(): Blob | null {
    return this.recordedBlob;
  }

  /** The MIME type chosen for this recording session (empty string before start). */
  get mimeType(): string {
    return this.selectedMime;
  }

  private releaseStream(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }
}
