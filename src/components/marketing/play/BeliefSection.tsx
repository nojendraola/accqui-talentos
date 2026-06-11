"use client";

/**
 * BeliefSection — the founding belief ("Why we exist", section id "why").
 *
 * This is NOT a feature section. It renders BELIEF from landingContent in
 * the manifesto's register: prose width, generous whitespace, one quiet
 * fade-up on the whole block, and a single text-link door to /story.
 *
 * Hard rules inherited from the content contract (landingContent.ts):
 *  - "Fifteen minutes" is rhetoric, never a statistic — no stat blocks,
 *    no source lines, no icons, no cards may ever attach to it.
 *  - The only CTA is the story door; the section asks, it never sells.
 *
 * Motion: ONE whileInView fade-up for the entire block. useReducedMotion
 * short-circuits it because Framer's JS-driven transforms are not covered
 * by the CSS prefers-reduced-motion override in play-base.css.
 */

import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { BELIEF } from "../landingContent";

// Mirrors --ease-out-expo in play-base.css. Swap to the shared import once
// src/lib/play-motion.ts ships (owned by the motion-tokens agent).
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function BeliefSection() {
  const reduced = useReducedMotion();

  return (
    <section
      className="play-section"
      id={BELIEF.id}
      aria-label={BELIEF.eyebrow}
    >
      <motion.div
        // `initial={false}` renders the block in its settled state for
        // reduced-motion readers — no fade, no translate, no surprise.
        initial={reduced ? false : { opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.15 }}
        transition={{ duration: 0.56, ease: EASE_OUT_EXPO }}
        style={{
          // Prose column, not a layout grid — the section is a breath
          // between the interactive movements either side of it.
          maxWidth: "var(--prose-max)",
          marginInline: "auto",
        }}
      >
        {/* Un-numbered eyebrow on purpose: the numbered sequence belongs to
            the feature movements; this section sits outside that rhythm. */}
        <span className="play-eyebrow">{BELIEF.eyebrow}</span>

        {/* The big quiet heading. House display scale, one notch below the
            feature-section h2 ceiling — large enough to land, calm enough
            not to shout. */}
        <h2
          className="play-h2"
          style={{
            fontSize: "clamp(34px, 5.5vw, 64px)",
            marginBottom: "clamp(28px, 4vw, 44px)",
          }}
        >
          {BELIEF.heading}
        </h2>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "1.4em",
            fontSize: "var(--fs-body-lg)",
            lineHeight: "var(--lh-prose)",
            color: "var(--ink-2)",
          }}
        >
          {BELIEF.paragraphs.map((para) => (
            <p key={para} style={{ margin: 0 }}>
              {para}
            </p>
          ))}
        </div>

        {/* The story door — a quiet text link, deliberately not a pill.
            The only honest next step while the answer is still unbuilt. */}
        <p style={{ margin: "clamp(28px, 4vw, 44px) 0 0" }}>
          <Link
            href={BELIEF.cta.href}
            style={{
              display: "inline-block",
              fontSize: "var(--fs-body-lg)",
              fontWeight: 600,
              color: "var(--ink)",
              textDecorationLine: "underline",
              textDecorationThickness: 2,
              textUnderlineOffset: 5,
            }}
          >
            {BELIEF.cta.label}
          </Link>
        </p>
      </motion.div>
    </section>
  );
}
