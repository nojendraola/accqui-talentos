"use client";

// Animated number that counts up to its final value when scrolled into view.
// The final value is what renders on the server (so the page is correct with
// JS off / for crawlers); on the client it animates from 0 the first time it
// enters the viewport. Writes to the DOM node directly (no React state) so it
// never trips the react-hooks/set-state-in-effect rule. The displayed words
// are identical to before — e.g. "11M", "£5.5bn", "1%".

import { useEffect, useRef } from "react";
import { useInView } from "motion/react";

export function CountUp({
  value,
  prefix = "",
  suffix = "",
  smallSuffix,
  decimals = 0,
  duration = 1.6,
}: {
  value: number;
  prefix?: string;
  suffix?: string;
  /** Rendered inside a <span class="small"> (matches the trust-figure markup). */
  smallSuffix?: string;
  decimals?: number;
  duration?: number;
}) {
  const numRef = useRef<HTMLSpanElement>(null);
  const inView = useInView(numRef, { once: true, margin: "0px 0px -10% 0px" });

  useEffect(() => {
    const node = numRef.current;
    if (!inView || !node) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let raf = 0;
    let start = 0;
    const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

    const step = (now: number) => {
      if (!start) start = now;
      const t = Math.min(1, (now - start) / (duration * 1000));
      node.textContent = (value * easeOutCubic(t)).toFixed(decimals);
      if (t < 1) raf = requestAnimationFrame(step);
    };

    node.textContent = (0).toFixed(decimals);
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [inView, value, decimals, duration]);

  return (
    <span>
      {prefix}
      <span ref={numRef}>{value.toFixed(decimals)}</span>
      {suffix}
      {smallSuffix ? <span className="small">{smallSuffix}</span> : null}
    </span>
  );
}
