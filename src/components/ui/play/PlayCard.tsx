"use client";

// PlayCard — a soft, rounded card surface. Used by the portal status,
// the join paths, fieldsets, and any reusable Play surface.

import type { ReactNode, HTMLAttributes } from "react";

type Tone = "default" | "muted" | "dashed";

interface PlayCardProps extends Omit<HTMLAttributes<HTMLDivElement>, "className"> {
  children: ReactNode;
  tone?: Tone;
  className?: string;
}

export function PlayCard({
  children,
  tone = "default",
  className = "",
  ...rest
}: PlayCardProps) {
  const toneClass =
    tone === "muted"  ? "play-card play-card--muted"  :
    tone === "dashed" ? "play-card play-card--dashed" :
                        "play-card";
  return (
    <div className={`${toneClass} ${className}`.trim()} {...rest}>
      {children}
    </div>
  );
}
