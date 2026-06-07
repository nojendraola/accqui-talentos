"use client";

// A custom trailing cursor glow. Pure DOM via a ref (no React state — lint-safe,
// no re-renders). Hidden on touch devices. Used by the extreme designs.

import { useEffect, useRef } from "react";

export function CursorGlow({
  color = "#7C5CFF",
  size = 26,
}: {
  color?: string;
  size?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (
      typeof window === "undefined" ||
      window.matchMedia("(pointer: coarse)").matches
    ) {
      el.style.display = "none";
      return;
    }

    let x = window.innerWidth / 2;
    let y = window.innerHeight / 2;
    let tx = x;
    let ty = y;
    let raf = 0;

    const onMove = (e: PointerEvent) => {
      tx = e.clientX;
      ty = e.clientY;
    };
    const onOver = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      const interactive = t?.closest("a, button, input, [role='button']");
      el.style.transform += "";
      el.dataset.hover = interactive ? "1" : "";
      el.style.scale = interactive ? "2.1" : "1";
      el.style.opacity = interactive ? "0.35" : "0.6";
    };
    const loop = () => {
      x += (tx - x) * 0.18;
      y += (ty - y) * 0.18;
      el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
      raf = requestAnimationFrame(loop);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerover", onOver);
    raf = requestAnimationFrame(loop);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerover", onOver);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        width: size,
        height: size,
        borderRadius: "50%",
        background: color,
        filter: "blur(7px)",
        opacity: 0.6,
        pointerEvents: "none",
        zIndex: 9998,
        mixBlendMode: "screen",
        transition: "scale 0.2s ease, opacity 0.2s ease",
        willChange: "transform",
      }}
    />
  );
}
