"use client";

// PlayMagneticLink — the magnetic-button primitive used on the homepage's
// hero CTAs, factored out as a shared primitive so other surfaces (like
// /book/[interviewId]'s "Pick a time" CTA) can match the same interaction
// tier without duplicating the implementation.
//
// Behaviour matches the original in HeroPlay.tsx exactly:
//   • Pointer position drives a useMotionValue → useSpring drift on the inner
//     span (0.28× translation, snappy spring).
//   • Disabled on coarse-pointer devices (read lazily inside the handler so
//     no SSR window access).
//   • Disabled on prefers-reduced-motion.
//   • Inner span carries the visible chrome; outer <Link> is the hit target.
//   • CSS lives in src/app/designs/play/hero.css under .play-mag / .play-mag__inner.

import { useRef, useCallback, type PointerEvent as ReactPointerEvent } from "react";
import { motion, useMotionValue, useSpring, useReducedMotion } from "motion/react";
import Link from "next/link";

const SPRING = { stiffness: 380, damping: 26, mass: 0.55 };

interface PlayMagneticLinkProps {
  href: string;
  className?: string;
  children: React.ReactNode;
  ariaLabel?: string;
  /** Anchor target — only respected for external URLs (mailto:/tel:/http*). */
  target?: "_blank" | "_self" | "_parent" | "_top";
  /** Anchor rel — only respected for external URLs. */
  rel?: string;
}

export function PlayMagneticLink({
  href,
  className = "",
  children,
  ariaLabel,
  target,
  rel,
}: PlayMagneticLinkProps) {
  const reduced = useReducedMotion();

  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(mx, SPRING);
  const sy = useSpring(my, SPRING);

  const ref = useRef<HTMLAnchorElement>(null);

  const onMove = useCallback(
    (e: ReactPointerEvent<HTMLAnchorElement>) => {
      // Pointer-coarse check is safe here: this handler only fires in the browser.
      if (reduced || window.matchMedia("(pointer: coarse)").matches) return;
      const rect = ref.current?.getBoundingClientRect();
      if (!rect) return;
      mx.set((e.clientX - (rect.left + rect.width / 2)) * 0.28);
      my.set((e.clientY - (rect.top + rect.height / 2)) * 0.28);
    },
    [reduced, mx, my],
  );

  const onLeave = useCallback(() => {
    mx.set(0);
    my.set(0);
  }, [mx, my]);

  const isExternal = /^(https?:|mailto:|tel:)/i.test(href);

  const inner = (
    <motion.span className="play-mag__inner" style={{ x: sx, y: sy }}>
      {children}
    </motion.span>
  );

  if (isExternal) {
    return (
      <a
        href={href}
        ref={ref}
        className={`play-mag ${className}`.trim()}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        aria-label={ariaLabel}
        target={target}
        rel={rel ?? (target === "_blank" ? "noreferrer noopener" : undefined)}
      >
        {inner}
      </a>
    );
  }

  return (
    <Link
      href={href}
      ref={ref}
      className={`play-mag ${className}`.trim()}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      aria-label={ariaLabel}
    >
      {inner}
    </Link>
  );
}
