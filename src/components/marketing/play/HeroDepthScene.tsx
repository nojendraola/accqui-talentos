"use client";

import { useEffect, useRef } from "react";

/**
 * Decorative spatial model for the homepage hero.
 *
 * The scene is CSS 3D rather than a second application runtime: all meaningful
 * content remains real HTML outside it, while capable pointer devices receive
 * a responsive depth layer. Reduced-motion and touch users get a static frame.
 */
export function HeroDepthScene() {
  const sceneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    if (reduced || coarse) return;

    let frame = 0;
    let pointerX = window.innerWidth / 2;
    let pointerY = window.innerHeight / 2;

    const render = () => {
      frame = 0;
      const x = pointerX / window.innerWidth - 0.5;
      const y = pointerY / window.innerHeight - 0.5;
      scene.style.setProperty("--depth-rotate-y", `${x * 11}deg`);
      scene.style.setProperty("--depth-rotate-x", `${y * -8}deg`);
      scene.style.setProperty("--depth-shift-x", `${x * 18}px`);
      scene.style.setProperty("--depth-shift-y", `${y * 14}px`);
    };

    const onPointerMove = (event: PointerEvent) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (!frame) frame = requestAnimationFrame(render);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={sceneRef} className="play-depth" aria-hidden="true">
      <div className="play-depth__halo" />
      <div className="play-depth__orbit play-depth__orbit--outer">
        <span>Renter signal</span>
        <span>Human review</span>
      </div>
      <div className="play-depth__orbit play-depth__orbit--inner">
        <span>Evidence</span>
        <span>Decision</span>
      </div>

      <div className="play-depth__rig">
        <div className="play-depth__room">
          <div className="play-depth__face play-depth__face--back">
            <div className="play-depth__brandline">
              <span>ACCQUI / LIVE SYSTEM</span>
              <i />
            </div>
            <strong>Experience becomes signal.</strong>
            <div className="play-depth__pipeline">
              <div><b>01</b><span>Review</span><em>LIVE</em></div>
              <div><b>02</b><span>Talent</span><em>LIVE</em></div>
              <div><b>03</b><span>Research</span><em>LIVE</em></div>
            </div>
          </div>
          <div className="play-depth__face play-depth__face--floor">
            <span>CONSENT</span><span>TRACEABILITY</span><span>HUMAN AUTHORITY</span>
          </div>
          <div className="play-depth__face play-depth__face--side">
            <span>LISTEN</span><span>STRUCTURE</span><span>ACT</span>
          </div>
          <div className="play-depth__node play-depth__node--blue">R</div>
          <div className="play-depth__node play-depth__node--coral">T</div>
          <div className="play-depth__node play-depth__node--lime">S</div>
        </div>
      </div>

      <div className="play-depth__signal play-depth__signal--one">
        <span>01</span><strong>Renter review</strong><small>Structured evidence</small>
      </div>
      <div className="play-depth__signal play-depth__signal--two">
        <span>02</span><strong>Letter draft</strong><small>Human controlled</small>
      </div>
      <div className="play-depth__signal play-depth__signal--three">
        <span>03</span><strong>What we heard</strong><small>Published learning</small>
      </div>
    </div>
  );
}
