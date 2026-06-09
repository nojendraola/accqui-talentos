"use client";

// Encouragement interstitial — the momentum-building moment between
// question clusters (aiApply's "Smart move!" / "Outstanding!" screens,
// in accqui voice). A floating emoji-in-halo, a mono eyebrow, a warm
// line, and a single "Keep going →" CTA.

import type { ScreenConfig } from "./screens";

export function InterstitialScreen({
  screen,
  onContinue,
}: {
  screen: ScreenConfig;
  onContinue: () => void;
}) {
  const ix = screen.interstitial;
  if (!ix) return null;
  return (
    <div className="play-flow__interstitial">
      <div className="play-flow__ix-emoji" aria-hidden="true">
        {ix.emoji}
      </div>
      <p className="play-flow__ix-eyebrow">{ix.eyebrow}</p>
      <p className="play-flow__ix-body">{ix.body}</p>
      <button type="button" className="play-flow__cta" onClick={onContinue} autoFocus>
        Keep going
        <span className="play-flow__cta__arrow" aria-hidden="true">→</span>
      </button>
    </div>
  );
}
