"use client";

/**
 * THE STAKES — TheStakes section for the "play" design.
 *
 * Interactive data moment that makes the scale of UK renting injustice visceral:
 *  1. Three giant animated CountUp stat blocks with hover accent-flip.
 *  2. A 100-square grid — 99 muted, 1 coral — animating in on scroll.
 *     Hover makes the coral square pulse. Caption drives the injustice home.
 *
 * Lint-safe rules:
 *  - Reveals driven by Framer whileInView (no setState in useEffect).
 *  - 100-grid is static markup; CSS + Framer handle all animation.
 *  - CountUp writes to the DOM node directly (see CountUp.tsx).
 *  - Reduced-motion: stagger/scale/fade transitions disabled via play-base.css
 *    media query; CountUp short-circuits on prefers-reduced-motion.
 *
 * Performance notes:
 *  - Dot stagger uses a single whileInView on the parent grid + CSS custom
 *    property --i so only ONE IntersectionObserver fires for all 100 dots.
 *  - The coral dot gets a Framer whileHover; the 99 plain dots do not.
 */

import type { CSSProperties } from "react";
import { motion } from "motion/react";
import { CountUp } from "../CountUp";
import { TRUST } from "../landingContent";

/* ─── Animation helpers ─────────────────────────────────────────── */

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

function fadeUp(delay = 0) {
  return {
    initial: { opacity: 0, y: 40 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.12 } as const,
    transition: { duration: 0.65, ease: EASE_OUT, delay },
  };
}

function fadeIn(delay = 0) {
  return {
    initial: { opacity: 0 },
    whileInView: { opacity: 1 },
    viewport: { once: true, amount: 0.12 } as const,
    transition: { duration: 0.5, ease: EASE_OUT, delay },
  };
}

/* ─── Stat block ────────────────────────────────────────────────── */

interface StatBlockProps {
  fig: (typeof TRUST.figs)[number];
  index: number;
}

function StatBlock({ fig, index }: StatBlockProps) {
  const isPound = fig.unit === "bn";
  const isPercent = fig.unit === "%";
  const numericValue = parseFloat(fig.value.replace("£", ""));

  // Build the transition by merging the hover-scale shortcut INTO the fadeUp
  // transition object so it does not replace the whole thing.
  const { transition: fadeTransition, ...fadeRest } = fadeUp(index * 0.14);
  const mergedTransition = {
    ...fadeTransition,
    scale: { duration: 0.2, ease: "easeOut" as const },
  };

  return (
    <motion.div
      className="stakes-stat"
      role="group"
      aria-label={`${fig.value}${fig.unit} — ${fig.lbl}`}
      {...fadeRest}
      transition={mergedTransition}
      whileHover={{ scale: 1.03 }}
    >
      <div className="stakes-stat__value" aria-hidden="true">
        {isPound && (
          <CountUp
            prefix="£"
            value={numericValue}
            decimals={1}
            suffix="bn"
            duration={2.2}
          />
        )}
        {isPercent && (
          <CountUp value={numericValue} suffix="%" duration={2.2} />
        )}
        {!isPound && !isPercent && (
          <CountUp value={numericValue} suffix="k" duration={2.2} />
        )}
      </div>
      <p className="stakes-stat__lbl">{fig.lbl}</p>
      <span className="stakes-stat__src">{fig.src}</span>
    </motion.div>
  );
}

/* ─── 100-square deposit grid ───────────────────────────────────── */

// Squares animate in with a stagger driven by a single parent whileInView +
// CSS custom property --i. This registers ONE IntersectionObserver for all
// 100 dots rather than 100 separate observers.
// The coral dot (index 0) gets a Framer whileHover; plain dots get none.

const GRID_SIZE = 100;
const CORAL_INDEX = 0; // position 0 = the ONE disputed deposit
const LEGEND_ID = "stakes-grid-legend";

function DepositGrid() {
  return (
    <motion.div
      className="stakes-grid-wrap"
      {...fadeIn(0)}
      viewport={{ once: true, amount: 0.2 }}
    >
      {/* Heading + caption */}
      <div className="stakes-grid__header">
        <motion.p className="stakes-grid__caption" {...fadeUp(0.05)}>
          <strong>£5.5bn</strong> sits in protected schemes.
          Only <strong>1%</strong> is ever formally disputed each year.
        </motion.p>
      </div>

      {/* The grid — single IO observer on the parent; dots stagger via CSS --i */}
      {/*
        role="img" + aria-label describes the whole visualisation.
        aria-describedby ties the legend text to it so AT users hear both.
        All 100 dot spans are aria-hidden (decorative marks).
      */}
      <motion.div
        className="stakes-grid"
        role="img"
        aria-label="100-square grid representing UK rental deposits."
        aria-describedby={LEGEND_ID}
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true, amount: 0.1 }}
        transition={{ duration: 0.3, ease: EASE_OUT }}
      >
        {Array.from({ length: GRID_SIZE }, (_, i) => {
          const isCoral = i === CORAL_INDEX;

          if (isCoral) {
            return (
              <motion.span
                key={i}
                className="stakes-dot stakes-dot--coral"
                aria-hidden="true"
                style={{ "--i": i } as CSSProperties}
                whileHover={{ scale: 1.6 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
              />
            );
          }

          return (
            <span
              key={i}
              className="stakes-dot"
              aria-hidden="true"
              style={{ "--i": i } as CSSProperties}
            />
          );
        })}
      </motion.div>

      {/* Legend — also the accessible description for the grid image */}
      <motion.div
        id={LEGEND_ID}
        className="stakes-grid__legend"
        {...fadeIn(0.35)}
      >
        <span className="stakes-grid__legend-item stakes-grid__legend-item--muted">
          <span className="stakes-grid__legend-dot" aria-hidden="true" />
          Undisputed deposit (99 of 100)
        </span>
        <span className="stakes-grid__legend-item stakes-grid__legend-item--coral">
          <span
            className="stakes-grid__legend-dot stakes-grid__legend-dot--coral"
            aria-hidden="true"
          />
          Formally disputed (1 of 100)
        </span>
      </motion.div>

      {/* Activist framing */}
      <motion.p className="stakes-grid__aside" {...fadeUp(0.4)}>
        The money is protected. The power to challenge it is not.
      </motion.p>
    </motion.div>
  );
}

/* ─── Root export ───────────────────────────────────────────────── */

export function TheStakes() {
  return (
    <section
      className="play-stakes play-section"
      id="stakes"
      aria-label="The scale of the problem"
    >
      {/* Eyebrow + heading */}
      <header className="stakes-header">
        <motion.span className="play-eyebrow" {...fadeIn(0)}>
          The stakes
        </motion.span>
        <motion.h2 className="play-h2 stakes-heading" {...fadeUp(0.07)}>
          {TRUST.heading}
        </motion.h2>
      </header>

      {/* Three animated stat blocks */}
      {/*
        role="list" requires direct children to carry role="listitem".
        StatBlock renders role="group" (corrected from the invalid role="figure"),
        so we wrap each one in a listitem div here rather than pushing the role
        down into StatBlock's motion.div (which is already semantically labelled).
      */}
      <div className="stakes-stats" role="list">
        {TRUST.figs.map((fig, i) => (
          <div key={i} role="listitem">
            <StatBlock fig={fig} index={i} />
          </div>
        ))}
      </div>

      {/* The 1% grid — signature interactive moment */}
      <DepositGrid />
    </section>
  );
}
