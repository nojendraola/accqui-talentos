"use client";

// Session-scoped voice consent. Shared across every VoiceAnswerInput in the
// application so the consent modal is shown ONCE, not per field. The grant is
// also persisted per-answer in the DB (via saveVoiceAnswerMeta) — this context
// is just the in-session memory so we don't nag the candidate repeatedly.

import { createContext, useCallback, useContext, useMemo, useState } from "react";

export interface VoiceConsentState {
  /** True once the candidate has agreed to voice transcription. */
  granted: boolean;
  /** Optional: they additionally allowed storing the audio with their application. */
  audioStorage: boolean;
  /** ISO timestamp of when consent was granted (client clock). */
  grantedAt: string | null;
}

interface VoiceConsentContextValue extends VoiceConsentState {
  grant: (opts: { audioStorage: boolean }) => void;
  reset: () => void;
}

const VoiceConsentContext = createContext<VoiceConsentContextValue | null>(null);

export function VoiceConsentProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<VoiceConsentState>({
    granted: false,
    audioStorage: false,
    grantedAt: null,
  });

  const grant = useCallback((opts: { audioStorage: boolean }) => {
    setState({
      granted: true,
      audioStorage: opts.audioStorage,
      grantedAt: new Date().toISOString(),
    });
  }, []);

  const reset = useCallback(
    () => setState({ granted: false, audioStorage: false, grantedAt: null }),
    [],
  );

  const value = useMemo<VoiceConsentContextValue>(
    () => ({ ...state, grant, reset }),
    [state, grant, reset],
  );

  return (
    <VoiceConsentContext.Provider value={value}>
      {children}
    </VoiceConsentContext.Provider>
  );
}

/**
 * Read voice consent. Returns a safe default if no provider is mounted (so a
 * VoiceAnswerInput used outside the wizard still renders — it just always asks
 * for consent and never remembers it).
 */
export function useVoiceConsent(): VoiceConsentContextValue {
  const ctx = useContext(VoiceConsentContext);
  if (ctx) return ctx;
  // Fallback no-op context (no provider). Voice still works; consent isn't
  // remembered across fields. This keeps the component robust in isolation.
  return {
    granted: false,
    audioStorage: false,
    grantedAt: null,
    grant: () => {},
    reset: () => {},
  };
}
