"use client";

// Encouragement interstitial — the momentum-building moment between
// question clusters (aiApply's "Smart move!" / "Outstanding!" screens,
// in accqui voice). Hierarchy matches the reference: large floating
// graphic → bold headline → small muted body → pill CTA. No card —
// everything floats on the page background.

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
      <h2 className="play-flow__ix-title">{ix.eyebrow}</h2>
      <p className="play-flow__ix-body">{ix.body}</p>
      <button type="button" className="play-flow__cta" onClick={onContinue} autoFocus>
        Continue
        <span className="play-flow__cta__arrow" aria-hidden="true">→</span>
      </button>
    </div>
  );
}
