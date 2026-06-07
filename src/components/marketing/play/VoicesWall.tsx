"use client";

/**
 * VoicesWall — Accqui's interactive testimony wall.
 *
 * Six real UK renters' quotes rendered as a lively "pinned cuttings" wall.
 * Each card tilts toward the pointer in 3D on hover, lifts, and straightens.
 * Cards stagger in on scroll. The drumbeat of the same story, told six times,
 * is conveyed through a coral underline repeated on every quote and a faint
 * "and another…" rhythm between rows.
 *
 * Lint-safe: tilt driven entirely through motion values + pointer handlers.
 * No setState in effects. Touch + prefers-reduced-motion both disable tilt.
 */

import {
  useRef,
  useCallback,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  motion,
  useMotionValue,
  useSpring,
  useReducedMotion,
} from "motion/react";
import { VOICES } from "../landingContent";
import { IMG } from "../landingImages";

/* ── Constants ─────────────────────────────────────────────────── */

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
const SPRING_TILT = { stiffness: 280, damping: 26, mass: 0.85 };

/**
 * Per-card static offsets (rotation degrees, x/y nudge px, and font-size
 * multiplier) that give the wall its hand-pinned, irregular feel.
 * These are fixed — no randomness — so SSR and client match exactly.
 */
interface CardStyle {
  rotate: number;
  tx: number;
  ty: number;
  scaleQ: number;
}

const CARD_STYLES: CardStyle[] = [
  { rotate: -2.5, tx: 0,   ty: 0,    scaleQ: 1.05 },
  { rotate:  1.8, tx: 6,   ty: -8,   scaleQ: 1.0  },
  { rotate: -1.2, tx: -4,  ty: 4,    scaleQ: 1.08 },
  { rotate:  3.0, tx: 2,   ty: -4,   scaleQ: 0.98 },
  { rotate: -2.0, tx: -6,  ty: 8,    scaleQ: 1.02 },
  { rotate:  1.4, tx: 4,   ty: -6,   scaleQ: 1.06 },
];

/* ── Individual voice card ─────────────────────────────────────── */

interface VoiceCardProps {
  item: (typeof VOICES.items)[number];
  index: number;
  avatarSrc: string;
}

function VoiceCard({ item, index, avatarSrc }: VoiceCardProps) {
  const reduced = useReducedMotion();

  /* Detect coarse pointer (touch) once — safe outside effects */
  const isTouch =
    typeof window !== "undefined" &&
    window.matchMedia("(pointer: coarse)").matches;

  /* Motion values — mutated only in pointer handlers, never in effects */
  const rotX  = useMotionValue<number>(0);
  const rotY  = useMotionValue<number>(0);
  const srX   = useSpring(rotX, SPRING_TILT);
  const srY   = useSpring(rotY, SPRING_TILT);
  const lift  = useMotionValue<number>(0);
  const sLift = useSpring(lift, { stiffness: 260, damping: 24 });

  /* Stable base angle so the card sits pinned until hover straightens it */
  const baseRotate = CARD_STYLES[index]!.rotate;
  const rotZ  = useMotionValue<number>(baseRotate);
  const srZ   = useSpring(rotZ, { stiffness: 200, damping: 22 });

  const cardRef = useRef<HTMLDivElement>(null);

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (reduced || isTouch) return;
      const rect = cardRef.current?.getBoundingClientRect();
      if (!rect) return;
      const px = (e.clientX - rect.left) / rect.width - 0.5;
      const py = (e.clientY - rect.top)  / rect.height - 0.5;
      rotY.set(px * 16);
      rotX.set(-py * 16);
      rotZ.set(0);   /* straighten on hover */
      lift.set(-12); /* lift upward (negative y) */
    },
    [reduced, isTouch, rotX, rotY, rotZ, lift]
  );

  const handlePointerLeave = useCallback(() => {
    rotX.set(0);
    rotY.set(0);
    rotZ.set(baseRotate); /* return to pinned angle */
    lift.set(0);
  }, [rotX, rotY, rotZ, lift, baseRotate]);

  /* Stagger entrance — row-aware (3 per row on desktop) */
  const rowDelay = Math.floor(index / 3) * 0.12;
  const colDelay = (index % 3) * 0.09;

  const cs = CARD_STYLES[index] ?? CARD_STYLES[0]!;

  return (
    <motion.li
      className="vw-card-wrapper"
      style={{ x: cs.tx, y: cs.ty }}
      initial={{ opacity: 0, y: 48, scale: 0.93 }}
      whileInView={{ opacity: 1, y: cs.ty, scale: 1 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: 0.7, ease: EASE_OUT, delay: rowDelay + colDelay }}
    >
      <motion.div
        ref={cardRef}
        className="vw-card"
        style={{
          rotateX: srX,
          rotateY: srY,
          rotateZ: srZ,
          y: sLift,
          transformStyle: "preserve-3d",
          transformPerspective: 1000,
        }}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
      >
        {/* ── Pinned corner dot (decorative) ─────────────── */}
        <div className="vw-card__pin" aria-hidden="true" />

        {/*
         * <figure> groups the quote and its attribution so AT announces
         * them as a semantic unit. Per HTML spec, <cite> belongs outside
         * <blockquote>, in the <figcaption>, not inside it.
         */}
        <figure className="vw-card__figure">
          {/* ── Source marker row ────────────────────────── */}
          <div className="vw-card__top">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={avatarSrc}
              alt=""
              aria-hidden="true"
              loading="lazy"
              className="vw-card__avatar"
            />
            <span className="vw-card__marker">{item.marker}</span>
          </div>

          {/* ── The quote — big, blunt, human ────────────── */}
          <blockquote className="vw-card__quote" style={{ fontSize: `${cs.scaleQ}em` }}>
            {item.quote}
          </blockquote>

          {/* ── Coral underline — the drumbeat ───────────── */}
          <div className="vw-card__underline" aria-hidden="true" />

          {/* ── Source attribution — <cite> in figcaption ── */}
          <figcaption className="vw-card__src">
            <cite>{item.src}</cite>
          </figcaption>
        </figure>
      </motion.div>
    </motion.li>
  );
}

/* ── "And another…" rhythm divider ────────────────────────────── */

function RhythmDivider({ label }: { label: string }) {
  return (
    <motion.div
      className="vw-rhythm"
      aria-hidden="true"
      initial={{ opacity: 0, scaleX: 0.6 }}
      whileInView={{ opacity: 1, scaleX: 1 }}
      viewport={{ once: true, amount: 0.5 }}
      transition={{ duration: 0.55, ease: EASE_OUT }}
    >
      <span className="vw-rhythm__line" />
      <span className="vw-rhythm__text">{label}</span>
      <span className="vw-rhythm__line" />
    </motion.div>
  );
}

/* ══════════════════════════════════════════════════════════════════
   VOICES WALL — exported root
══════════════════════════════════════════════════════════════════ */

export function VoicesWall() {
  const row1 = VOICES.items.slice(0, 3);
  const row2 = VOICES.items.slice(3, 6);

  return (
    <section
      className="play-voices play-section"
      id="voices"
      aria-labelledby="voices-heading"
    >
      {/* ── Section header ─────────────────────────────────── */}
      <div className="vw-header">
        <motion.span
          className="play-eyebrow vw-eyebrow"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: 0.4, ease: EASE_OUT }}
        >
          {VOICES.eyebrow}
        </motion.span>

        <motion.h2
          id="voices-heading"
          className="play-h2 vw-h2"
          initial={{ opacity: 0, y: 28 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.65, ease: EASE_OUT, delay: 0.07 }}
        >
          {VOICES.heading}
        </motion.h2>
      </div>

      {/* ── Wall — row 1 ───────────────────────────────────── */}
      <ul className="vw-wall" role="list" aria-label="Renter testimonies, first row">
        {row1.map((item, i) => (
          <VoiceCard
            key={item.marker}
            item={item}
            index={i}
            avatarSrc={IMG.avatars[i]}
          />
        ))}
      </ul>

      {/* ── Rhythm divider between rows ────────────────────── */}
      <RhythmDivider label="and another…" />

      {/* ── Wall — row 2 ───────────────────────────────────── */}
      <ul className="vw-wall" role="list" aria-label="Renter testimonies, second row">
        {row2.map((item, i) => (
          <VoiceCard
            key={item.marker}
            item={item}
            index={i + 3}
            avatarSrc={IMG.avatars[i + 3]}
          />
        ))}
      </ul>
    </section>
  );
}
