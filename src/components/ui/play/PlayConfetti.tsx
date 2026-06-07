"use client";

// PlayConfetti — a one-shot DOM-based confetti burst.
// Used on celebratory moments (e.g. application submission). Lighter than
// the canvas-driven version in MoveInStudio: pure DOM transforms + CSS
// animation, no per-frame JavaScript, fully GPU-composited.
//
// Suppressed entirely under prefers-reduced-motion (the CSS animation in
// play-base.css disables the keyframes; the component still mounts cleanly).

import { useId, type CSSProperties } from "react";

const COLORS = [
  "var(--lime)",
  "var(--blue)",
  "var(--coral)",
  "var(--paper)",
  "var(--lime)",
] as const;

interface Piece {
  left: string;
  color: string;
  delay: string;
  duration: string;
  rotate: string;
  scale: string;
}

/**
 * Generate deterministic pieces from the parent id so SSR + client hydration
 * see the same particle layout. (Math.random at render time would cause a
 * hydration warning — and React 19 strict mode would catch it.)
 */
function deterministicPieces(seed: string, count: number): Piece[] {
  // Tiny LCG seeded by hashing the id string.
  let s = 0;
  for (let i = 0; i < seed.length; i++) s = (s * 31 + seed.charCodeAt(i)) | 0;
  const rng = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  return Array.from({ length: count }, (_, i) => ({
    left: `${(rng() * 100).toFixed(2)}%`,
    color: COLORS[i % COLORS.length],
    delay: `${(rng() * 0.4).toFixed(2)}s`,
    duration: `${(1.1 + rng() * 0.7).toFixed(2)}s`,
    rotate: `${(rng() * 360).toFixed(0)}deg`,
    scale: `${(0.8 + rng() * 0.6).toFixed(2)}`,
  }));
}

interface PlayConfettiProps {
  /** How many particles to render. Default 32 (≈ MoveInStudio's). */
  count?: number;
  /** Optional ARIA label for the wrap; default is decorative (aria-hidden). */
  ariaLabel?: string;
}

export function PlayConfetti({ count = 32, ariaLabel }: PlayConfettiProps) {
  const id = useId();
  const pieces = deterministicPieces(id, count);
  return (
    <div
      className="play-confetti"
      aria-hidden={ariaLabel ? undefined : true}
      aria-label={ariaLabel}
      role={ariaLabel ? "status" : undefined}
    >
      {pieces.map((p, i) => (
        <span
          key={i}
          className="play-confetti__piece"
          style={
            {
              left: p.left,
              background: p.color,
              animationDelay: p.delay,
              animationDuration: p.duration,
              "--rot": p.rotate,
              "--scale-end": p.scale,
            } as CSSProperties & Record<string, string>
          }
        />
      ))}
    </div>
  );
}
