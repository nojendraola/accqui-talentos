"use client";

/**
 * VoicesWall — Accqui's interactive testimony wall.
 *
 * Six real UK renters' quotes rendered as a lively "pinned cuttings" wall.
 * Each card tilts gently toward the pointer in 3D on hover (4° max — tightened
 * from the original so the reading experience isn't hijacked by physics),
 * lifts slightly, and straightens. Cards stagger in on scroll.
 *
 * Lint-safe: tilt driven entirely through motion values + pointer handlers.
 * No setState in effects. Touch + prefers-reduced-motion both disable tilt.
 *
 * Typography note: per design directives v2 §6.6, testimony copy is editorial-
 * magazine scale (clamp 24–36px), weight 400, tight leading, warm near-black
 * (--ink-2). Attribution renders in monospace uppercase. This is the Stripe
 * pull-quote move — the testimony reads as content, not card chrome.
 */

import {
  useRef,
  useCallback,
  type PointerEvent as ReactPointerEvent,
  type CSSProperties,
} from "react";
import {
  motion,
  useMotionValue,
  useSpring,
  useReducedMotion,
} from "motion/react";
import Link from "next/link";
import { VOICES } from "../landingContent";

/* ── Motion constants ──────────────────────────────────────────────
   Inlined from the design directive §4.2. Will be replaced with an
   import from `@/lib/play-motion` once that module lands (see Tokens
   phase coordination note). Values match the spec exactly.
   ─────────────────────────────────────────────────────────────── */

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
/** SPRINGS.tilt from the shared motion vocab — gentle, slow-to-settle. */
const SPRING_TILT = { stiffness: 280, damping: 26, mass: 0.85 };
/** Entrance lift (was 48 → 24 per §4.3 "tighter motion reads more confident"). */
const ENTRANCE_LIFT_PX = 24;
/** Stagger between children (60ms — §4.2 STAGGER). */
const STAGGER_S = 0.06;
/** Entrance duration in seconds (DUR.entrance). */
const DUR_ENTRANCE = 0.56;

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

/**
 * Editorial pull-quote style — applied inline so we don't have to
 * touch voices.css (out of scope for this surface owner). Uses
 * design tokens added in the Tokens phase.
 */
const QUOTE_STYLE: CSSProperties = {
  /* clamp from body-lg up to magazine pull-quote (pushed up so testimony
     dominates each card) */
  fontSize: "clamp(27px, 2.8vw, 40px)",
  fontWeight: "var(--fw-regular)" as unknown as number,
  lineHeight: "var(--lh-tight)",
  letterSpacing: "var(--track-tight)",
  color: "var(--ink-2)",
  fontStyle: "normal",
};

/**
 * Attribution row — monospace uppercase 11px per §6.6. The mono face is
 * how Accqui marks "data" (source, timestamp, ID) versus "voice" (the
 * quote body in humanist sans).
 */
const ATTRIB_STYLE: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: "var(--fs-mono-xs)",
  fontWeight: 500,
  letterSpacing: "var(--track-mono)",
  textTransform: "uppercase",
  color: "var(--muted)",
  fontStyle: "normal",
};

const MARKER_STYLE: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: "var(--fs-mono-xs)",
  fontWeight: 500,
  letterSpacing: "var(--track-mono)",
  textTransform: "uppercase",
  color: "var(--muted)",
};

/**
 * Card chrome overrides — hairline border only. Shadows are deliberately
 * NOT set here: the layered rest shadow lives on `.vw-card` in voices.css
 * and the stronger lift on `.vw-card:hover`. (An earlier inline
 * `boxShadow: var(--shadow-flat)` here was silently flattening every card,
 * since --shadow-flat resolves to `none` and an inline style outranks the
 * stylesheet.) We keep the transition so border + shadow ease smoothly.
 */
const CARD_STYLE: CSSProperties = {
  border: "1px solid var(--line)",
  borderRadius: "var(--r-card)",
  transition:
    "border-color var(--dur-mid) var(--ease-out), " +
    "box-shadow var(--dur-mid) var(--ease-out)",
};

/* ── Individual voice card ─────────────────────────────────────── */

interface VoiceCardProps {
  item: (typeof VOICES.items)[number];
  index: number;
}

function VoiceCard({ item, index }: VoiceCardProps) {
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

  /**
   * Tilt max reduced from 16° → 4° per §6.6. Reading testimony shouldn't
   * fight a hover physics layer. The wall still moves — just more quietly.
   */
  const TILT_MAX_DEG = 4;

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (reduced || isTouch) return;
      const rect = cardRef.current?.getBoundingClientRect();
      if (!rect) return;
      const px = (e.clientX - rect.left) / rect.width - 0.5;
      const py = (e.clientY - rect.top)  / rect.height - 0.5;
      rotY.set(px * TILT_MAX_DEG * 2);
      rotX.set(-py * TILT_MAX_DEG * 2);
      rotZ.set(0);   /* straighten on hover */
      lift.set(-8);  /* subtler lift (was -12) */
    },
    [reduced, isTouch, rotX, rotY, rotZ, lift]
  );

  const handlePointerLeave = useCallback(() => {
    rotX.set(0);
    rotY.set(0);
    rotZ.set(baseRotate); /* return to pinned angle */
    lift.set(0);
  }, [rotX, rotY, rotZ, lift, baseRotate]);

  /* Stagger entrance — 60ms per directive §4.2 STAGGER. Row-aware so
     cards in row 2 don't race row 1. */
  const colDelay = (index % 3) * STAGGER_S;
  const rowDelay = Math.floor(index / 3) * (STAGGER_S * 2);

  const cs = CARD_STYLES[index] ?? CARD_STYLES[0]!;

  return (
    <motion.li
      className="vw-card-wrapper"
      style={{ x: cs.tx, y: cs.ty }}
      initial={{ opacity: 0, y: ENTRANCE_LIFT_PX, scale: 0.96 }}
      whileInView={{ opacity: 1, y: cs.ty, scale: 1 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{
        duration: DUR_ENTRANCE,
        ease: EASE_OUT_EXPO,
        delay: rowDelay + colDelay,
      }}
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
          ...CARD_STYLE,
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
          {/* ── Source marker row ────────────────────────────
              Avatar discs removed (Sprint 5): they invented personhood the
              provenance note then had to disclaim. The marker stands alone. */}
          <div className="vw-card__top">
            <span className="vw-card__marker" style={MARKER_STYLE}>
              {item.marker}
            </span>
          </div>

          {/*
           * The quote — editorial pull-quote scale. We scale modestly per
           * card (scaleQ) for hand-pinned irregularity, but the base
           * typography is set by QUOTE_STYLE so we get the magazine feel
           * regardless of position. Weight 400, --ink-2, --lh-tight.
           */}
          <blockquote
            className="vw-card__quote"
            style={{ ...QUOTE_STYLE, fontSize: `calc(clamp(27px, 2.8vw, 40px) * ${cs.scaleQ})` }}
          >
            {item.quote}
          </blockquote>

          {/* ── Coral underline — the drumbeat ───────────── */}
          <div className="vw-card__underline" aria-hidden="true" />

          {/* ── Source attribution — mono uppercase ─────── */}
          <figcaption className="vw-card__src" style={ATTRIB_STYLE}>
            <cite style={ATTRIB_STYLE}>{item.src}</cite>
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
      transition={{ duration: DUR_ENTRANCE, ease: EASE_OUT_EXPO }}
    >
      <span className="vw-rhythm__line" />
      <span className="vw-rhythm__text">{label}</span>
      <span className="vw-rhythm__line" />
    </motion.div>
  );
}

/* ── Featured lead quote ──────────────────────────────────────────
   One voice, amplified — a full-width pull-quote that leads the section
   so the wall lands as an emotional beat, not a grid of equal cards. The
   text is pulled straight from VOICES.items (verbatim by construction);
   the same quote also appears in the wall below as one of the six.
   Entrance matches the section <h2> exactly (initial opacity:0 → fade-up),
   so no-JS (global noscript fallback) and reduced-motion behave identically.
   ─────────────────────────────────────────────────────────────── */

function FeaturedVoice({ item }: { item: (typeof VOICES.items)[number] }) {
  return (
    <motion.figure
      className="vw-feature"
      initial={{ opacity: 0, y: ENTRANCE_LIFT_PX }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: DUR_ENTRANCE, ease: EASE_OUT_EXPO }}
    >
      <blockquote className="vw-feature__quote">{item.quote}</blockquote>

      {/* Enlarged coral drumbeat — same stroke as the wall, more weight */}
      <div className="vw-feature__underline" aria-hidden="true" />

      {/* Mono marker + source beneath — the "data" register under the voice */}
      <figcaption className="vw-feature__meta">
        <span className="vw-feature__marker">{item.marker}</span>
        <cite className="vw-feature__src">{item.src}</cite>
      </figcaption>
    </motion.figure>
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
        {/*
         * Numbered marketing eyebrow — VoicesWall is section 05 per the
         * design directive §6.6. The mono "05 /" prefix is the new Accqui
         * section-opener signal, replacing the old 26×3 coral bar.
         */}
        <motion.span
          className="play-eyebrow play-eyebrow--numbered vw-eyebrow"
          data-num="05"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
        >
          {VOICES.eyebrow}
        </motion.span>

        <motion.h2
          id="voices-heading"
          className="play-h2 vw-h2"
          initial={{ opacity: 0, y: ENTRANCE_LIFT_PX }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{
            duration: DUR_ENTRANCE,
            ease: EASE_OUT_EXPO,
            delay: STAGGER_S,
          }}
          style={{
            fontSize: "var(--fs-h2)",
            fontWeight: "var(--fw-semibold)" as unknown as number,
            letterSpacing: "var(--track-display)",
            lineHeight: "var(--lh-display)",
          }}
        >
          {VOICES.heading}
        </motion.h2>
      </div>

      {/* ── Featured lead quote — item 2, amplified above the wall ── */}
      <FeaturedVoice item={VOICES.items[2]!} />

      {/* ── Wall — row 1 ───────────────────────────────────── */}
      <ul className="vw-wall" role="list" aria-label="Renter testimonies, first row">
        {row1.map((item, i) => (
          <VoiceCard key={item.marker} item={item} index={i} />
        ))}
      </ul>

      {/* ── Rhythm divider between rows ────────────────────── */}
      <RhythmDivider label="and another…" />

      {/* ── Wall — row 2 ───────────────────────────────────── */}
      <ul className="vw-wall" role="list" aria-label="Renter testimonies, second row">
        {row2.map((item, i) => (
          <VoiceCard key={item.marker} item={item} index={i + 3} />
        ))}
      </ul>

      {/* Provenance — honesty beats implication. */}
      <p
        style={{
          maxWidth: 560,
          margin: "32px auto 0",
          textAlign: "center",
          fontSize: 13,
          lineHeight: 1.6,
          color: "var(--muted)",
        }}
      >
        {VOICES.note}
      </p>

      {/* The wall's closing question — the research instrument as an
          invitation, in the same quiet register as the provenance note. */}
      <p
        style={{
          maxWidth: 560,
          margin: "16px auto 0",
          textAlign: "center",
          fontSize: 13,
          lineHeight: 1.6,
          color: "var(--muted)",
        }}
      >
        {VOICES.question.lead}{" "}
        <Link
          href={VOICES.question.href}
          style={{
            color: "var(--ink-2)",
            textDecorationLine: "underline",
            textUnderlineOffset: 3,
          }}
        >
          {VOICES.question.label}
        </Link>
      </p>
    </section>
  );
}
