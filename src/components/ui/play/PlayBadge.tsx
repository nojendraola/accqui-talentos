"use client";

// PlayBadge — a small pill used for kickers, status, and dateline-style chips.

import type { ReactNode } from "react";

type Tone = "blue" | "coral" | "lime" | "ink" | "muted";

const TONE_CLASS: Record<Tone, string> = {
  blue:   "play-badge play-badge--blue",
  coral:  "play-badge play-badge--coral",
  lime:   "play-badge play-badge--lime",
  ink:    "play-badge play-badge--ink",
  muted:  "play-badge play-badge--muted",
};

export function PlayBadge({
  children,
  tone = "blue",
  withDot = false,
  className = "",
}: {
  children: ReactNode;
  tone?: Tone;
  withDot?: boolean;
  className?: string;
}) {
  return (
    <span className={`${TONE_CLASS[tone]} ${className}`.trim()}>
      {withDot && <span className="play-badge__dot" aria-hidden="true" />}
      {children}
    </span>
  );
}
