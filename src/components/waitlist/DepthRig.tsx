"use client";

import { useEffect, useRef, type ReactNode } from "react";

// CSS-3D tilt rig, the same approach as the homepage's HeroDepthScene: the
// children are real HTML (keyboard- and screen-reader-visible); this only sets
// two rotation variables from the pointer. Reduced-motion and touch users get
// the static frame, and small screens flatten it entirely via CSS.
export function DepthRig({
  children,
  className = "",
  intensity = 1,
}: {
  children: ReactNode;
  className?: string;
  /** Scales the pointer tilt; 1 = the homepage hero feel, ~0.6 for cards. */
  intensity?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    if (reduced || coarse) return;

    let frame = 0;
    let px = 0.5;
    let py = 0.5;
    const render = () => {
      frame = 0;
      const x = px - 0.5;
      const y = py - 0.5;
      el.style.setProperty("--depth-rotate-y", `${x * 12 * intensity}deg`);
      el.style.setProperty("--depth-rotate-x", `${y * -9 * intensity}deg`);
    };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      px = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
      py = Math.min(1, Math.max(0, (e.clientY - r.top) / Math.max(1, r.height)));
      if (!frame) frame = requestAnimationFrame(render);
    };
    const onLeave = () => {
      px = 0.5;
      py = 0.5;
      if (!frame) frame = requestAnimationFrame(render);
    };
    const scene = el.parentElement ?? el;
    scene.addEventListener("pointermove", onMove, { passive: true });
    scene.addEventListener("pointerleave", onLeave, { passive: true });
    return () => {
      scene.removeEventListener("pointermove", onMove);
      scene.removeEventListener("pointerleave", onLeave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [intensity]);

  return (
    <div ref={ref} className={`gw-rig ${className}`.trim()}>
      {children}
    </div>
  );
}
