"use client";

import { useState, useSyncExternalStore } from "react";

const KEY = "accqui_talentos_cookie_consent";

// SSR-safe read of localStorage. Server renders `true` (banner hidden) so
// there's no flash; client hydrates with the real value.
function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
}
function getSnapshot() {
  return localStorage.getItem(KEY) !== null;
}
function getServerSnapshot() {
  return true;
}

export function CookieBanner() {
  const persistedDecision = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );
  // Storage events don't fire on the tab that writes them, so we shadow
  // the snapshot in local state once the user clicks.
  const [dismissedHere, setDismissedHere] = useState(false);

  if (persistedDecision || dismissedHere) return null;

  function record(accepted: boolean) {
    localStorage.setItem(
      KEY,
      JSON.stringify({ accepted, at: Date.now() }),
    );
    setDismissedHere(true);
  }

  return (
    <div
      role="dialog"
      aria-labelledby="cookie-title"
      className="fixed bottom-0 left-0 right-0 z-50 bg-[var(--brand-ink)] text-[var(--brand-cream)] border-t-[3px] border-[var(--brand-rust)]"
    >
      <div className="max-w-5xl mx-auto px-6 py-4 flex flex-wrap items-center gap-4 justify-between">
        <p id="cookie-title" className="text-sm max-w-3xl">
          We use essential cookies to keep your application secure and a couple
          of analytics cookies to understand what works. No third-party trackers.{" "}
          <a href="/privacy" className="underline" style={{ color: "var(--brand-ochre)" }}>
            Privacy notice
          </a>
          .
        </p>
        <div className="flex gap-2 shrink-0">
          <button
            onClick={() => record(false)}
            className="px-4 py-2 text-xs font-bold uppercase tracking-[0.16em] border-2 border-[var(--brand-cream)]/40 hover:border-[var(--brand-cream)] transition-colors"
          >
            Essential only
          </button>
          <button
            onClick={() => record(true)}
            className="px-4 py-2 text-xs font-bold uppercase tracking-[0.16em] bg-[var(--brand-cream)] text-[var(--brand-ink)] hover:bg-[var(--brand-ochre)] transition-colors"
          >
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}
