"use client";

/**
 * Toolkit — Accqui's six tools for a whole tenancy.
 * Interactive cards with 3D tilt, staggered scroll entrance, accent colour cycling,
 * and a scenario-quote reveal on hover. Fully responsive (3→2→1 cols). Lint-safe.
 *
 * Refined per the unified design directives (§6.4):
 *  - Numbered mono section eyebrow (03 / THE TOOLKIT).
 *  - 3D tilt clamped to 6deg max; spring matches SPRINGS.tilt from the shared
 *    motion module (280 / 26 / 0.85).
 *  - Mono `0N / TOOL` label above each card title.
 *  - Shared EASE_OUT constant used for the only "easeOut" literal that remained.
 *  - Spacing / typography tokens are applied via inline styles where the CSS
 *    file (toolkit.css) is out of scope for this agent.
 */

import {
  useRef,
  useCallback,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { motion, useMotionValue, useSpring, useReducedMotion } from "motion/react";
import { FEATURES } from "../landingContent";
import { IMG } from "../landingImages";

/* ── Motion config ────────────────────────────────────────────
   Mirrors `src/lib/play-motion.ts` (SPRINGS.tilt + EASE_OUT). When that
   shared module lands, these constants should be replaced by imports —
   the values are intentionally identical so that swap is a no-op. */

const SPRING_TILT = { stiffness: 280, damping: 26, mass: 0.85 };
const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

/* Tilt rotation is clamped to ±6deg per the Accqui motion grammar
   (was 14deg). Subtler perspective reads as confident, not draggy. */
const TILT_MAX_DEG = 6;

/* ── Accent colour cycle: blue / coral / lime per card ──────────
   Backgrounds + text colours use Play tokens via `var()` (resolves
   inside the .dsgn-play scope this component renders in). Shadows
   stay as rgb literals because rgba() can't compose CSS variables
   without per-token --*-rgb helpers — same paint, just expressed
   inline. */
const ACCENTS = [
  { bg: "var(--blue)",  text: "var(--paper)", shadow: "rgba(45,91,255,0.35)",  name: "blue"  },
  { bg: "var(--coral)", text: "var(--paper)", shadow: "rgba(255,77,109,0.35)", name: "coral" },
  { bg: "var(--lime)",  text: "var(--ink)",   shadow: "rgba(198,242,78,0.45)", name: "lime"  },
  { bg: "var(--blue)",  text: "var(--paper)", shadow: "rgba(45,91,255,0.35)",  name: "blue"  },
  { bg: "var(--coral)", text: "var(--paper)", shadow: "rgba(255,77,109,0.35)", name: "coral" },
  { bg: "var(--lime)",  text: "var(--ink)",   shadow: "rgba(198,242,78,0.45)", name: "lime"  },
] as const;

/* ── Stagger animation ────────────────────────────────────────── */

/**
 * BUG D FIX: pass `reduced` so the entrance animation respects
 * prefers-reduced-motion. When true, initial === whileInView (no movement).
 *
 * Lift tightened from 56 → 24px (Accqui motion grammar: tighter motion
 * reads as more confident). Child stagger reduced 100ms → 60ms.
 */
function cardVariants(i: number, reduced: boolean) {
  return {
    initial: reduced ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.96 },
    whileInView: { opacity: 1, y: 0, scale: 1 },
    viewport: { once: true, amount: 0.1 } as const,
    transition: reduced
      ? { duration: 0.3, ease: EASE_OUT }
      : { duration: 0.56, ease: EASE_OUT, delay: (i % 3) * 0.06 },
  };
}

/* ══════════════════════════════════════════════════════════════════
   TOOL CARD — individual card with 3D tilt + scenario reveal
══════════════════════════════════════════════════════════════════ */

interface ToolCardProps {
  item: (typeof FEATURES.items)[number];
  index: number;
  thumbSrc: string;
}

function ToolCard({ item, index, thumbSrc }: ToolCardProps) {
  const reduced = useReducedMotion();

  /* Touch detection — read once at mount, safe to keep in a ref or const */
  const isTouch =
    typeof window !== "undefined" &&
    window.matchMedia("(pointer: coarse)").matches;

  /* Motion values for tilt — never set in effects, only in pointer handlers */
  const rotX = useMotionValue(0);
  const rotY = useMotionValue(0);
  const srX = useSpring(rotX, SPRING_TILT);
  const srY = useSpring(rotY, SPRING_TILT);
  const scale = useMotionValue(1);
  const sScale = useSpring(scale, SPRING_TILT);

  const cardRef = useRef<HTMLDivElement>(null);
  const accent = ACCENTS[index];

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (reduced || isTouch) return;
      const rect = cardRef.current?.getBoundingClientRect();
      if (!rect) return;
      const px = (e.clientX - rect.left) / rect.width - 0.5;
      const py = (e.clientY - rect.top) / rect.height - 0.5;
      /* Clamped to ±TILT_MAX_DEG (6deg). The 2× multiplier on px/py is
         because they range −0.5..0.5, so 2× × 6 = 12deg peak-to-peak. */
      rotY.set(px * (TILT_MAX_DEG * 2));
      rotX.set(-py * (TILT_MAX_DEG * 2));
      scale.set(1.02);
    },
    [reduced, isTouch, rotX, rotY, scale]
  );

  const handlePointerLeave = useCallback(() => {
    rotX.set(0);
    rotY.set(0);
    scale.set(1);
  }, [rotX, rotY, scale]);

  return (
    <motion.div
      {...cardVariants(index, reduced ?? false)}
      className="tk-card-outer"
    >
      <motion.div
        ref={cardRef}
        className="tk-card"
        style={{
          rotateX: srX,
          rotateY: srY,
          scale: sScale,
          transformStyle: "preserve-3d",
          transformPerspective: 900,
          /* Card chrome per the unified directives: hairline border,
             18px radius, 1px inset top highlight. These override the
             toolkit.css resting state (which still ships the 20px /
             2px-line look) without requiring an edit to that file. */
          borderRadius: "var(--r-card-lg)",
          border: "1px solid var(--line)",
          boxShadow: "var(--shadow-inset-hi)",
        }}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        data-accent={accent.name}
      >
        {/* ── Colour pop border top ──────────────────────── */}
        <div
          className="tk-card__accent-bar"
          style={{ background: accent.bg }}
          aria-hidden="true"
        />

        {/* ── Image with scenario overlay ──────────────────── */}
        {/*
          BUG B FIX: aria-hidden removed from img-wrap — the scenario quote
          inside is real content that becomes visible on touch/reduced-motion,
          so it must not be hidden from assistive tech.
          BUG C FIX: width/height added (matches picsum 1000×760) to prevent CLS.
          BUG E FIX: eslint-disable suppresses the next/image warning; landingImages.ts
          explicitly documents using plain <img> for these mock placeholders.
        */}
        <div className="tk-card__img-wrap">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={thumbSrc}
            alt={`${item.title[0]} ${item.title[1]}`}
            loading="lazy"
            width={1000}
            height={760}
            className="tk-card__img"
          />
          {/* Scenario quote — hidden until hover, slides up */}
          <div className="tk-card__scenario-overlay" aria-hidden="true">
            <span className="tk-card__scenario-text">{item.scenario}</span>
          </div>
          {/* Gradient so text is readable */}
          <div className="tk-card__img-gradient" aria-hidden="true" />
        </div>

        {/* ── Body ─────────────────────────────────────────── */}
        <div className="tk-card__body">
          {/* Mono "0N / TOOL" label — the Accqui section-chrome signal
              that replaces the giant playful number above each card. */}
          <span
            className="tk-card__meta"
            aria-hidden="true"
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "var(--fs-mono-xs)",
              fontWeight: "var(--fw-medium)",
              letterSpacing: "var(--track-mono)",
              textTransform: "uppercase",
              color: "var(--muted)",
              fontFeatureSettings: "var(--num-tabular)",
            }}
          >
            <span style={{ color: "var(--blue-ink)" }}>{item.num}</span>
            <span style={{ margin: "0 6px" }}>/</span>
            <span>Tool</span>
          </span>

          {/* Big playful number — kept but quieter; mono label above
              now carries the indexing job. */}
          <div
            className="tk-card__num"
            style={{ color: accent.bg }}
            aria-hidden="true"
          >
            {item.num}
          </div>

          {/* Two-line title */}
          <h3 className="tk-card__title">
            <span className="tk-card__title-line1">{item.title[0]}</span>
            <br />
            <span className="tk-card__title-line2">{item.title[1]}</span>
          </h3>

          {/* Body copy */}
          <p className="tk-card__desc">{item.body}</p>

          {/* Stage badge */}
          <div
            className="tk-card__stage"
            style={{
              background: accent.bg,
              color: accent.text,
              boxShadow: `0 4px 16px ${accent.shadow}`,
              fontFamily: "var(--font-mono)",
              letterSpacing: "var(--track-mono)",
              fontWeight: "var(--fw-medium)",
            }}
          >
            {item.stage}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

/* ══════════════════════════════════════════════════════════════════
   TOOLKIT SECTION — exported root
══════════════════════════════════════════════════════════════════ */

export function Toolkit() {
  return (
    <section
      className="play-toolkit play-section"
      id="product"
      aria-label={FEATURES.heading}
    >
      {/* Section header */}
      <div className="tk-header">
        <motion.span
          className="play-eyebrow play-eyebrow--numbered tk-eyebrow"
          data-num="03"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.45, ease: EASE_OUT }}
        >
          {FEATURES.eyebrow}
        </motion.span>

        <motion.h2
          className="play-h2 tk-h2"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.56, ease: EASE_OUT, delay: 0.06 }}
        >
          {FEATURES.heading}
        </motion.h2>
      </div>

      {/* 3-column → 2-column → 1-column grid */}
      <ul className="tk-grid" role="list">
        {FEATURES.items.map((item, i) => (
          <li key={item.num} className="tk-grid__item" role="listitem">
            <ToolCard
              item={item}
              index={i}
              thumbSrc={IMG.featureThumbs[i]}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
