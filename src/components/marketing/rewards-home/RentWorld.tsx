"use client";

import { useEffect, useRef } from "react";
import { Logo } from "@/components/ui/Logo";

/** Decoration only: all meaning and controls are in the server-rendered page. */
export function RentWorld({ paused }: { paused: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<
    import("./rent-world-engine").RentWorldController | null
  >(null);
  const pauseRef = useRef(paused);
  useEffect(() => {
    pauseRef.current = paused;
    controller.current?.setPaused(paused);
  }, [paused]);
  useEffect(() => {
    let cancelled = false;
    const element = host.current;
    if (!element) return;
    void import("./rent-world-engine")
      .then(({ createRentWorld }) => {
        if (cancelled) return;
        controller.current = createRentWorld(element, pauseRef.current);
      })
      .catch(() => {
        element.dataset.renderState = "fallback";
      });
    return () => {
      cancelled = true;
      controller.current?.dispose();
      controller.current = null;
    };
  }, []);
  return (
    <div
      ref={host}
      className="rh-world"
      aria-hidden="true"
      data-render-state="fallback"
    >
      <div className="rh-world__fallback">
        <Logo variant="wordmark" tone="paper" size="xl" asLink={false} />
        <span>RENT. REWARDED.</span>
        <strong>
          Your rent.
          <br />
          More possibilities.
        </strong>
        <span>RENT → CREDIT → LOCAL SAVINGS</span>
      </div>
    </div>
  );
}
