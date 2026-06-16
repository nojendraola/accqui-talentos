"use client";

// VoiceAnswerInput — a drop-in replacement for <TextAreaField> that lets a
// candidate dictate a long-form answer (optional; typing always works).
//
// Default engine: the browser's Web Speech API (no server key, works today).
// Transcription happens on-device-ish (in Chrome the audio is sent to Google to
// transcribe — we disclose this in the consent copy). Other providers (Wispr,
// etc.) sit behind the voice service abstraction and a server route.
//
// Lint: the strict `react-hooks/set-state-in-effect` rule is honoured — the only
// effect is a cleanup, support is read via useSyncExternalStore, and every other
// setState lives in an event handler or a recognition/ timer callback.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { VoiceTranscriptionService } from "@/lib/voice/client/voiceTranscriptionService";
import { insertTranscript, VOICE_MAX_DURATION_SECONDS } from "@/lib/voice/types";
import { useVoiceConsent } from "./VoiceConsentContext";
import { ConsentModal } from "./ConsentModal";
import { useFieldError } from "./fields";
import { saveVoiceAnswerMeta } from "@/app/join/apply/voice-actions";

// inputClass removed — Play design system uses .play-textarea directly

// useSyncExternalStore needs a stable subscribe; support never changes at runtime.
const noopSubscribe = () => () => {};

function fmt(ms: number): string {
  const s = Math.floor(ms / 1000);
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${mm}:${ss.toString().padStart(2, "0")}`;
}

export interface VoiceAnswerInputProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
  /** Needed to persist voice metadata + consent against the draft answer. */
  applicantId?: string;
  questionKey?: string;
  step?: number;
  disabled?: boolean;
  /** Suppress the "your voice is only used…" privacy note so it shows ONCE per
   *  screen (the first voice field on a grouped card renders it; the rest hide it). */
  hideVoiceNote?: boolean;
}

export function VoiceAnswerInput({
  value,
  onChange,
  placeholder,
  rows = 5,
  applicantId,
  questionKey,
  step = 0,
  disabled,
  hideVoiceNote,
}: VoiceAnswerInputProps) {
  const consent = useVoiceConsent();
  const svc = useMemo(() => new VoiceTranscriptionService({ provider: "browser" }), []);

  // SSR-safe: false on the server + first client render, then the real value.
  const supported = useSyncExternalStore(
    noopSubscribe,
    () => svc.getProviderStatus().supported,
    () => false,
  );

  const [recording, setRecording] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showConsent, setShowConsent] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  // Latest value, for multi-segment dictation closures. Synced via an effect —
  // never written during render (the react-hooks/refs rule forbids that).
  const valueRef = useRef(value);
  const [usedVoice, setUsedVoice] = useState(false);
  const originalTranscriptRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const metaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  // Cleanup only — no setState in the effect body.
  useEffect(() => {
    return () => {
      svc.abortLiveDictation();
      svc.cleanupAudio();
      if (timerRef.current) clearInterval(timerRef.current);
      if (metaTimerRef.current) clearTimeout(metaTimerRef.current);
    };
  }, [svc]);

  const persistMeta = useCallback(
    (
      nextValue: string,
      opts: { inputMethod: "voice" | "mixed"; edited: boolean; confidence?: number | null },
    ) => {
      if (!applicantId || !questionKey) return;
      if (metaTimerRef.current) clearTimeout(metaTimerRef.current);
      metaTimerRef.current = setTimeout(() => {
        void saveVoiceAnswerMeta({
          applicantId,
          questionKey,
          step,
          answer: nextValue,
          inputMethod: opts.inputMethod,
          originalTranscript: originalTranscriptRef.current,
          editedAfterTranscription: opts.edited,
          voiceProvider: "browser",
          transcriptConfidence: opts.confidence ?? null,
          voiceConsentGiven: true,
          audioStorageConsentGiven: consent.audioStorage,
        });
      }, 800);
    },
    [applicantId, questionKey, step, consent.audioStorage],
  );

  const stopDictation = useCallback(() => {
    svc.stopLiveDictation();
    setRecording(false);
    setInterim("");
    if (timerRef.current) clearInterval(timerRef.current);
  }, [svc]);

  const startDictation = useCallback(() => {
    setError(null);
    setInterim("");
    setElapsedMs(0);
    setRecording(true);

    const startedAt = Date.now();
    timerRef.current = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      setElapsedMs(elapsed);
      if (elapsed >= VOICE_MAX_DURATION_SECONDS * 1000) {
        svc.stopLiveDictation();
        setRecording(false);
        setInterim("");
        if (timerRef.current) clearInterval(timerRef.current);
      }
    }, 200);

    svc.startLiveDictation({
      lang: "en-GB",
      onInterim: (t) => setInterim(t),
      onFinal: (r) => {
        const next = insertTranscript(valueRef.current, r.transcript);
        valueRef.current = next;
        originalTranscriptRef.current = next;
        setUsedVoice(true);
        onChange(next);
        setInterim("");
        persistMeta(next, {
          inputMethod: "voice",
          edited: false,
          confidence: r.confidence ?? null,
        });
      },
      onError: (e) => {
        setError(e.message);
        setRecording(false);
        if (timerRef.current) clearInterval(timerRef.current);
      },
    });
  }, [svc, onChange, persistMeta]);

  const handleMicClick = useCallback(() => {
    if (recording) {
      stopDictation();
      return;
    }
    if (!consent.granted) {
      setShowConsent(true);
      return;
    }
    startDictation();
  }, [recording, consent.granted, stopDictation, startDictation]);

  const handleConsentConfirm = useCallback(
    (checked: Record<string, boolean>) => {
      setShowConsent(false);
      consent.grant({ audioStorage: Boolean(checked.store) });
      startDictation();
    },
    [consent, startDictation],
  );

  const handleTextChange = useCallback(
    (v: string) => {
      onChange(v);
      if (usedVoice) {
        persistMeta(v, { inputMethod: "mixed", edited: true });
      }
    },
    [onChange, persistMeta, usedVoice],
  );

  const handleClear = useCallback(() => {
    onChange("");
    setUsedVoice(false);
    originalTranscriptRef.current = null;
  }, [onChange]);

  const invalid = useFieldError();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <textarea
        value={value}
        onChange={(e) => handleTextChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        disabled={disabled}
        className="play-textarea"
        style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
        aria-describedby={questionKey ? `${questionKey}-voice-note` : undefined}
        aria-invalid={invalid || undefined}
      />

      {/* Live interim preview while dictating. */}
      {recording && interim && (
        <p
          className="play-field__helper"
          style={{ fontStyle: "italic" }}
          aria-live="polite"
        >
          {interim}…
        </p>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        {supported ? (
          <button
            type="button"
            onClick={handleMicClick}
            disabled={disabled}
            aria-pressed={recording}
            className={`play-btn play-btn--sm${recording ? "" : " play-btn-ghost"}`}
            style={
              recording
                ? {
                    background: "var(--coral)",
                    borderColor: "var(--coral)",
                    color: "var(--card)",
                    minHeight: 44,
                    ...(disabled ? { opacity: 0.5, cursor: "not-allowed" } : {}),
                  }
                : {
                    minHeight: 44,
                    ...(disabled ? { opacity: 0.5, cursor: "not-allowed" } : {}),
                  }
            }
          >
            <span
              aria-hidden
              className={recording ? "play-saveindicator__dot" : undefined}
              style={{
                display: "inline-block",
                width: 10,
                height: 10,
                borderRadius: "999px",
                background: recording ? "var(--card)" : "var(--coral)",
                animation: recording ? "play-pulse 1.2s ease-in-out infinite" : undefined,
              }}
            />
            {recording ? `Stop · ${fmt(elapsedMs)}` : "Speak your answer"}
          </button>
        ) : (
          <span className="play-field__helper">
            Voice input isn&apos;t available in this browser — please type your answer.
          </span>
        )}

        {value && usedVoice && !recording && (
          <button
            type="button"
            onClick={handleClear}
            className="play-btn play-btn--sm play-btn-ghost"
            style={{ color: "var(--muted)", borderColor: "transparent" }}
          >
            Clear
          </button>
        )}
      </div>

      {error && (
        <p className="play-field__error" aria-live="assertive">
          {error}{" "}
          <button
            type="button"
            onClick={startDictation}
            style={{ textDecoration: "underline", color: "inherit", background: "none", border: "none", cursor: "pointer", font: "inherit", padding: 0 }}
          >
            Try again
          </button>
        </p>
      )}

      {supported && !hideVoiceNote && (
        <p
          id={questionKey ? `${questionKey}-voice-note` : undefined}
          className="play-field__helper"
        >
          Your voice is only used to create your written answer. You can edit everything
          before submitting. We don&apos;t store your audio after transcription.
        </p>
      )}

      <ConsentModal
        open={showConsent}
        title="Use voice to answer faster"
        body={
          <>
            You can record your answer and we&apos;ll turn it into text. You can edit the
            answer before submitting, and your application is reviewed on the final written
            answer. In some browsers the audio is sent to the browser&apos;s speech service
            to transcribe it.
          </>
        }
        checkboxes={[
          {
            id: "transcribe",
            label: "I consent to Accqui processing my voice recording for transcription.",
            required: true,
          },
          {
            id: "store",
            label: "Allow Accqui to store my audio recording with my application (optional).",
          },
        ]}
        confirmLabel="Start recording"
        onConfirm={handleConsentConfirm}
        onCancel={() => setShowConsent(false)}
      />
    </div>
  );
}
