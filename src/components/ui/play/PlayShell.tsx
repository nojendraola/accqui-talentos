"use client";

// PlayShell — the page-level wrapper that establishes the .dsgn-play scope.
// Use this once at the root of any Play-styled page so the CSS tokens, focus
// ring, skip-link and (optionally) the custom cursor glow are active.
//
// The shell does NOT add visual chrome (no nav, no padding by default) — the
// page chooses how it composes inside. It only:
//   • opens the .dsgn-play scope (so all Play CSS applies)
//   • optionally mounts the skip-to-content link + #main anchor
//   • optionally mounts the custom cursor glow (off by default — Play homepage
//     wants it; forms generally don't)

import type { ReactNode } from "react";
import { CursorGlow } from "@/components/marketing/extreme/CursorGlow";

interface PlayShellProps {
  children: ReactNode;
  /** Render the custom blue trailing cursor. Off by default. */
  cursor?: boolean;
  /** Wrap children in <main id="main"> + render the skip-to-content link. */
  withMain?: boolean;
  /** Extra class on the root .dsgn-play wrapper. */
  className?: string;
}

export function PlayShell({
  children,
  cursor = false,
  withMain = true,
  className = "",
}: PlayShellProps) {
  return (
    <div className={`dsgn-play ${className}`.trim()}>
      {withMain && (
        <a href="#main" className="play-skip">
          Skip to content
        </a>
      )}
      {cursor && <CursorGlow color="#2D5BFF" />}
      {withMain ? <main id="main">{children}</main> : children}
    </div>
  );
}
