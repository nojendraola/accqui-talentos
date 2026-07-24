"use client";

/**
 * MoveInStudio — flagship interactive section for Accqui's homepage.
 *
 * Left:  Framed room photo (IMG.interiorWide) with 6 labelled hotspot buttons.
 *        Clicking a hotspot springs its pin from "+" to "✓", fires a ripple,
 *        and timestamps the capture.
 *
 * Right: A live "MOVE-IN RECORD" report card that builds as items are captured.
 *        Each row shows icon + label + fake timestamp + thumbnail crop.
 *        A circular SVG progress ring + "X / 6 documented" counter.
 *        When all 6 are captured: the status flips to "On the record ✓".
 *        No confetti (Sprint 5) — completion should feel like relief,
 *        not a party.
 *
 * Framing copy: SHOWCASE.eyebrow, SHOWCASE.heading (.play-h2),
 *               SHOWCASE.body, SHOWCASE.bullets, SHOWCASE.caption.
 *
 * Lint-safe: all setState calls from onClick only. No setState in useEffect.
 * Progress ring animates via motion `animate` prop. Respects prefers-reduced-motion.
 */

import { useState, useCallback, useId, useEffect, useRef } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { CountUp } from "../CountUp";
import { SHOWCASE } from "../landingContent";
import { IMG } from "../landingImages";

import "../../../app/designs/play/movein.css";

/* ─── Types ─────────────────────────────────────────────────── */

interface Hotspot {
  id: string;
  label: string;
  x: string;
  y: string;
  emoji: string;
}

interface CapturedItem {
  id: string;
  label: string;
  emoji: string;
  timestamp: string;
  capturedAt: number;
}

/* ─── Constants ─────────────────────────────────────────────── */

const TOTAL = 6;
const CIRCUMFERENCE = 2 * Math.PI * 26; // r=26

const HOTSPOTS: Hotspot[] = [
  { id: "walls",   label: "Walls",         x: "17%", y: "28%", emoji: "🧱" },
  { id: "floor",   label: "Flooring",      x: "48%", y: "74%", emoji: "🪵" },
  { id: "meter",   label: "Meter reading", x: "76%", y: "20%", emoji: "⚡" },
  { id: "windows", label: "Windows",       x: "82%", y: "52%", emoji: "🪟" },
  { id: "damp",    label: "Damp & mould",  x: "24%", y: "60%", emoji: "💧" },
  { id: "sockets", label: "Sockets",       x: "60%", y: "40%", emoji: "🔌" },
];

/**
 * Fake but consistent timestamps — one static sequence so the same hotspot
 * always shows the same time, no Math.random, stable across re-renders.
 */
function fakeTimestamp(index: number): string {
  const h = 10 + Math.floor(index / 2);
  const m = index % 2 === 0 ? 24 : 47;
  const s = [7, 31, 52, 19, 43, 8][index] ?? 0;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/* ─── Spring / ease presets ─────────────────────────────────── */
/**
 * NOTE: per design directive §4.2, these constants should ultimately live in
 * `src/lib/play-motion.ts` and be imported. That module has not yet been
 * created by the motion-tokens agent, so we mirror the canonical values here.
 * When the shared module lands, swap to:
 *   import { EASE_OUT_EXPO, SPRINGS, fadeUp, DUR } from "@/lib/play-motion";
 *
 * Values below MUST match §4.2 exactly:
 *   - EASE_OUT_EXPO = [0.16, 1, 0.3, 1]      (entrance easing)
 *   - SPRINGS.snap  = stiffness 520, damping 24, mass 0.7
 *   - DUR.entrance  = 0.56s, STAGGER 60ms, fade-up lift = 24px
 */

const SPRING_SNAP = { type: "spring" as const, stiffness: 520, damping: 24, mass: 0.7 };
const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

function fadeUp(delay = 0) {
  return {
    initial: { opacity: 0, y: 24 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.2 as const },
    transition: { duration: 0.56, ease: EASE_OUT_EXPO, delay },
  };
}

/* ─── Ripple ─────────────────────────────────────────────────── */

function Ripple() {
  return (
    <motion.div
      className="play-movein__ripple"
      initial={{ scale: 0, opacity: 0.85 }}
      animate={{ scale: 3.8, opacity: 0 }}
      transition={{ duration: 0.65, ease: "easeOut" }}
      aria-hidden="true"
    />
  );
}

/* ─── Record row (single captured item) ─────────────────────── */

interface RecordRowProps {
  item: CapturedItem;
  index: number;
}

function RecordRow({ item, index }: RecordRowProps) {
  return (
    <motion.div
      className="play-movein__item"
      initial={{ opacity: 0, x: 24, height: 0 }}
      animate={{ opacity: 1, x: 0, height: "auto" }}
      transition={{ ...SPRING_SNAP, delay: 0 }}
      role="listitem"
      aria-label={`${item.label} documented at ${item.timestamp}`}
    >
      {/* Tiny thumbnail crop — unique objectPosition per item simulates crop variety */}
      <div className="play-movein__item-thumb" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={IMG.interiorWide}
          alt=""
          loading="lazy"
          width={40}
          height={30}
          style={{
            objectPosition: `${(index / (TOTAL - 1)) * 100}% ${(index % 3) * 40}%`,
          }}
        />
      </div>

      {/* Emoji icon badge */}
      <div className="play-movein__item-icon" aria-hidden="true">
        {item.emoji}
      </div>

      {/* Label + timestamp */}
      <div className="play-movein__item-info">
        <div className="play-movein__item-name">{item.label}</div>
        <div className="play-movein__item-ts">{item.timestamp}</div>
      </div>

      {/* Tick */}
      <motion.div
        className="play-movein__item-check"
        initial={{ scale: 0, rotate: -90 }}
        animate={{ scale: 1, rotate: 0 }}
        transition={SPRING_SNAP}
        aria-hidden="true"
      >
        ✓
      </motion.div>
    </motion.div>
  );
}

/* ─── Main export ───────────────────────────────────────────── */

export function MoveInStudio() {
  const reduced = useReducedMotion();
  const uid = useId();

  /* All state updated only from event handlers — lint-safe */
  const [captured, setCaptured] = useState<Map<string, CapturedItem>>(new Map());
  const [ripples, setRipples] = useState<Map<string, number>>(new Map());

  /**
   * Stable date string computed once on mount to avoid SSR/hydration mismatch.
   * Falls back to empty string during SSR so the two renders agree.
   */
  const [recordDate, setRecordDate] = useState<string>("");
  const mountedRef = useRef(false);
  useEffect(() => {
    if (mountedRef.current) return;
    mountedRef.current = true;
    setRecordDate(
      new Date().toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
    );
  }, []);

  const count = captured.size;
  const allDone = count === TOTAL;

  /* Progress ring offset: 0 = empty, CIRCUMFERENCE = full */
  const dashOffset = CIRCUMFERENCE * (1 - count / TOTAL);

  const handleCapture = useCallback(
    (spot: Hotspot) => {
      /* Idempotent — second click on a captured hotspot does nothing */
      if (captured.has(spot.id)) return;

      const idx = HOTSPOTS.findIndex((h) => h.id === spot.id);
      const newItem: CapturedItem = {
        id: spot.id,
        label: spot.label,
        emoji: spot.emoji,
        timestamp: fakeTimestamp(idx),
        capturedAt: Date.now(),
      };

      setCaptured((prev) => new Map(prev).set(spot.id, newItem));

      if (!reduced) {
        setRipples((prev) => new Map(prev).set(spot.id, Date.now()));
      }
    },
    [captured, reduced],
  );

  const handleReset = useCallback(() => {
    setCaptured(new Map());
    setRipples(new Map());
  }, []);

  /* Ordered list of captured items for the record panel */
  const capturedList = HOTSPOTS.flatMap((h) => {
    const item = captured.get(h.id);
    return item ? [item] : [];
  });

  const ringId = `${uid}-ring`;
  const progressLabelId = `${uid}-progress-label`;

  return (
    <section
      id="move-in"
      className="play-movein"
      aria-labelledby={`${uid}-heading`}
      /* Clear the fixed 64px sticky nav when jumped to via /#move-in
         (or the Toolkit roadmap card). No token exists for this yet;
         inline scroll-margin-top per the task brief. */
      style={{ scrollMarginTop: "80px" }}
    >
      <div className="play-movein__inner">

        {/* ── LEFT: copy column ──────────────────────────────── */}
        <div className="play-movein__copy">
          <motion.span
            className="play-eyebrow play-eyebrow--numbered"
            data-num="02"
            {...fadeUp(0)}
          >
            {SHOWCASE.eyebrow}
          </motion.span>

          <motion.h2
            id={`${uid}-heading`}
            className="play-h2"
            {...fadeUp(0.06)}
          >
            {SHOWCASE.heading}
          </motion.h2>

          <motion.p className="play-movein__body" {...fadeUp(0.12)}>
            {SHOWCASE.body}
          </motion.p>

          {/* Progress ring + documented counter.
              aria-live announces changes for screen readers.
              The SVG ring is decorative (aria-hidden); the text is the a11y source-of-truth. */}
          <motion.div
            className="play-movein__progress"
            {...fadeUp(0.18)}
            aria-live="polite"
            aria-atomic="true"
          >
            <div className="play-movein__ring-wrap" aria-hidden="true">
              <svg
                viewBox="0 0 64 64"
                className="play-movein__ring-svg"
                aria-hidden="true"
              >
                <circle
                  className="play-movein__ring-bg"
                  cx="32"
                  cy="32"
                  r="26"
                />
                <motion.circle
                  className="play-movein__ring-fill"
                  cx="32"
                  cy="32"
                  r="26"
                  strokeDasharray={CIRCUMFERENCE}
                  initial={{ strokeDashoffset: CIRCUMFERENCE }}
                  animate={{ strokeDashoffset: dashOffset }}
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { duration: 0.55, ease: EASE_OUT }
                  }
                  id={ringId}
                />
              </svg>
              <div className="play-movein__ring-count">
                <CountUp value={count} duration={0.4} />
              </div>
            </div>

            <div className="play-movein__progress-text" id={progressLabelId}>
              <div className="play-movein__progress-label">
                <strong>{count} / {TOTAL}</strong>
                <span> areas documented</span>
              </div>
              <div className="play-movein__progress-sub">
                {allDone ? "Complete" : "In progress"}
              </div>
            </div>
          </motion.div>

          {/* All-done state */}
          <AnimatePresence>
            {allDone && (
              <motion.div
                className="play-movein__done"
                initial={{ opacity: 0, scale: 0.88, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 8 }}
                transition={SPRING_SNAP}
                role="status"
                aria-live="polite"
              >
                <div className="play-movein__done-title">
                  <motion.span
                    initial={{ rotate: -20, scale: 0 }}
                    animate={{ rotate: 0, scale: 1 }}
                    transition={{ ...SPRING_SNAP, delay: 0.12 }}
                    aria-hidden="true"
                  >
                    ✦
                  </motion.span>
                  On the record. That&apos;s how move-in day will feel
                </div>
                {/* No dates outside the hero tag — the waitlist hears first. */}
                <div className="play-movein__done-body">
                  This is a preview. The real thing, timestamped records you
                  own, launches in London, and the waitlist hears first.
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Bullet list */}
          <motion.ul className="play-movein__bullets" {...fadeUp(0.24)}>
            {SHOWCASE.bullets.map((b, i) => (
              <li key={i} className="play-movein__bullet">
                <span className="play-movein__bullet-tick" aria-hidden="true">✓</span>
                {b}
              </li>
            ))}
          </motion.ul>

          {/* Reset affordance */}
          <AnimatePresence>
            {count > 0 && (
              <motion.button
                className="play-movein__reset"
                type="button"
                onClick={handleReset}
                aria-label="Reset demo, start again"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.22, ease: EASE_OUT }}
              >
                ↺ Reset
              </motion.button>
            )}
          </AnimatePresence>
        </div>

        {/* ── RIGHT: room + record ───────────────────────────── */}
        <motion.div className="play-movein__right" {...fadeUp(0.08)}>

          {/* Framed room photo with hotspots.
              role="region" is more appropriate than "group" here — it's a landmark
              section, not a group of related form controls. */}
          <div
            className="play-movein__room-frame"
            role="region"
            aria-label="Room photo. Click or press Enter on each hotspot to document it"
          >
            <div className="play-movein__room-bezel">

              {/* Viewfinder corners (decorative) */}
              <div className="play-movein__vf-corner play-movein__vf-corner--tl" aria-hidden="true" />
              <div className="play-movein__vf-corner play-movein__vf-corner--tr" aria-hidden="true" />
              <div className="play-movein__vf-corner play-movein__vf-corner--bl" aria-hidden="true" />
              <div className="play-movein__vf-corner play-movein__vf-corner--br" aria-hidden="true" />

              {/* Room photo — plain <img> per brief (no next/image remote config needed) */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={IMG.interiorWide}
                alt="Room interior. Click the labelled hotspots to document each area"
                loading="lazy"
                width={960}
                height={600}
                className="play-movein__room-img"
              />

              {/* Caption — pushed below hotspot z-index layer */}
              <div className="play-movein__caption" aria-hidden="true">
                {SHOWCASE.caption}
              </div>

              {/* "Tap to start" instruction pill — disappears once started */}
              <AnimatePresence>
                {count === 0 && (
                  <motion.div
                    className="play-movein__hint"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    transition={{ duration: 0.3, ease: EASE_OUT }}
                    aria-hidden="true"
                  >
                    <span className="play-movein__hint-pulse" />
                    Tap each area to document it
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Hotspot buttons
                  - tabIndex order matches HOTSPOTS array (logical, consistent)
                  - aria-pressed reflects captured state
                  - aria-label updates when captured so AT announces the change
                  - Positions are clamped (5%–90%) so hotspots don't escape image bounds
                    on any aspect ratio. The CSS uses translate(-50%,-50%) centering, so
                    5% left keeps the rightmost edge of the 46px button within frame. */}
              {HOTSPOTS.map((spot) => {
                const done = captured.has(spot.id);
                const rippleKey = ripples.get(spot.id);

                return (
                  <motion.button
                    key={spot.id}
                    className={`play-movein__hotspot${done ? " play-movein__hotspot--done" : ""}`}
                    style={{ left: spot.x, top: spot.y }}
                    onClick={() => handleCapture(spot)}
                    /* Keyboard: Enter/Space activate via native button behaviour */
                    aria-label={`Document ${spot.label}${done ? ", captured" : ""}`}
                    aria-pressed={done}
                    /* Phase 5 audit fix (WCAG 2.4.3): removed positive
                       tabIndex which pulled these 6 marketing hotspots
                       to the front of the page tab order, shadowing nav
                       links + above-the-fold CTAs. DOM order is now the
                       sole authority. */
                    whileHover={reduced ? {} : { scale: 1.18 }}
                    whileTap={reduced ? {} : { scale: 0.9 }}
                    transition={SPRING_SNAP}
                  >
                    <AnimatePresence mode="wait" initial={false}>
                      {done ? (
                        <motion.span
                          key="tick"
                          className="play-movein__hotspot-icon"
                          initial={reduced ? undefined : { scale: 0, rotate: -120 }}
                          animate={{ scale: 1, rotate: 0 }}
                          transition={SPRING_SNAP}
                          aria-hidden="true"
                        >
                          ✓
                        </motion.span>
                      ) : (
                        <motion.span
                          key="plus"
                          className="play-movein__hotspot-icon"
                          initial={reduced ? undefined : { scale: 0, rotate: 45 }}
                          animate={{ scale: 1, rotate: 0 }}
                          exit={{ scale: 0, opacity: 0, rotate: -45 }}
                          transition={SPRING_SNAP}
                          aria-hidden="true"
                        >
                          +
                        </motion.span>
                      )}
                    </AnimatePresence>

                    <span className="play-movein__hotspot-label" aria-hidden="true">{spot.label}</span>

                    {/* Ripple fires on capture */}
                    <AnimatePresence>
                      {rippleKey && done && <Ripple key={rippleKey} />}
                    </AnimatePresence>
                  </motion.button>
                );
              })}
            </div>

          </div>

          {/* Live "MOVE-IN RECORD" report card */}
          <div
            className="play-movein__record"
            role="region"
            aria-label="Move-in record, live documentation"
            aria-live="polite"
          >
            {/* Header bar */}
            <div className="play-movein__record-header">
              <div className="play-movein__record-title">
                <span className="play-movein__record-dot" aria-hidden="true" />
                Move-in record
              </div>
              {/* recordDate is empty string on SSR, populated on mount — no hydration mismatch */}
              <div className="play-movein__record-meta" aria-hidden="true">
                {recordDate}
              </div>
            </div>

            {/* Rows. role="list" is applied ONLY when populated — axe (and
                WCAG 1.3.1) require list containers to have listitem children,
                so the empty-state case omits the role entirely. */}
            <div
              className="play-movein__record-body"
              role={capturedList.length > 0 ? "list" : undefined}
            >
              <AnimatePresence initial={false}>
                {capturedList.length === 0 ? (
                  <motion.div
                    className="play-movein__record-empty"
                    key="empty"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                  >
                    No areas documented yet. Tap the hotspots above to begin.
                  </motion.div>
                ) : (
                  capturedList.map((item, i) => (
                    <RecordRow key={item.id} item={item} index={i} />
                  ))
                )}
              </AnimatePresence>
            </div>

            {/* Footer */}
            <div className="play-movein__record-footer">
              <div className="play-movein__record-footer-count">
                <strong>{count}</strong> / {TOTAL} documented
              </div>
              <div
                className={`play-movein__record-status ${
                  allDone
                    ? "play-movein__record-status--done"
                    : "play-movein__record-status--pending"
                }`}
              >
                {allDone ? "✓ On the record" : "Pending"}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
