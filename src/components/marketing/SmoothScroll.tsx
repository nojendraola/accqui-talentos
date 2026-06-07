"use client";

// Lenis smooth (inertia) scrolling — the "heavy, expensive" scroll feel of
// premium brand sites. Scoped to the landing page: it inits on mount and
// destroys on unmount, so it never interferes with the app's forms/admin.
// Disabled entirely under prefers-reduced-motion.

import { useEffect } from "react";
import Lenis from "lenis";

export function SmoothScroll() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const lenis = new Lenis({
      lerp: 0.1, // gentle inertia — premium but not floaty
      smoothWheel: true,
    });

    let raf = 0;
    const loop = (time: number) => {
      lenis.raf(time);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      lenis.destroy();
    };
  }, []);

  return null;
}
