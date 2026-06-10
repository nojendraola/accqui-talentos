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
    <div className="dsgn-play">
      <div
        className="play-cookies"
        role="region"
        aria-label="Cookie consent"
      >
        <p className="play-cookies__msg">
          We use essential cookies to keep your application secure — nothing
          else runs today. With your OK we may add privacy-friendly analytics
          later. No third-party trackers, ever.{" "}
          <a href="/privacy">Privacy notice</a>.
        </p>
        <div className="play-cookies__actions">
          <button
            onClick={() => record(false)}
            className="play-btn play-btn-ghost play-btn--sm"
          >
            Essential only
          </button>
          <button
            onClick={() => record(true)}
            className="play-btn play-btn-primary play-btn--sm"
          >
            Accept all
          </button>
        </div>
      </div>
    </div>
  );
}
