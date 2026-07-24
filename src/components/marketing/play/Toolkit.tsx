"use client";

/**
 * Toolkit — what Accqui is building, in the order renting hurts.
 * Interactive text cards with 3D tilt, staggered scroll entrance, and accent
 * colour cycling. Fully responsive (3→2→1 cols). Lint-safe.
 *
 * Sprint 5: fake feature thumbnails removed — the tools are unshipped, so
 * mock screenshots were a quiet capability claim. Cards are now type-only;
 * the scenario quote renders in the body (it was hover-hidden over the
 * image). Stage labels (First / Next / Later / Researching) are quiet mono
 * text, not pricing-style chips — direction without deadlines.
 */

import {
  useRef,
  useCallback,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { motion, useMotionValue, useSpring, useReducedMotion } from "motion/react";
import { FEATURES } from "../landingContent";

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
   Decorative only (accent bar + big number) — Play tokens via `var()`
   resolve inside the .dsgn-play scope this component renders in.
   The stage label deliberately takes NO accent: it reads as meta. */
const ACCENTS = [
  { bg: "var(--blue)",  name: "blue"  },
  { bg: "var(--coral)", name: "coral" },
  { bg: "var(--lime)",  name: "lime"  },
  { bg: "var(--blue)",  name: "blue"  },
  { bg: "var(--coral)", name: "coral" },
  { bg: "var(--lime)",  name: "lime"  },
] as const;

/* ── In-page anchors for the two demos that already exist ──────
   Cards 01 (Move-in, documented.) and 02 (Letters that work.) each
   have a live interactive demo elsewhere on the page — MoveInStudio
   (#move-in) and LettersLab (#letters). Those two roadmap cards become
   real in-page anchor links that jump to their demo. Cards 03–06 have
   no demo yet, so they stay as plain, non-interactive type.
   Labels use "demo" (not "tool") deliberately: the tools are unshipped
   ("What we're building"), so a shipped-capability phrasing would be a
   quiet claim we don't make. */
const TOOL_ANCHORS: Record<string, { href: string; label: string }> = {
  "01": { href: "#move-in", label: "Jump to the move-in demo" },
  "02": { href: "#letters", label: "Jump to the letters demo" },
};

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
}

function ToolCard({ item, index }: ToolCardProps) {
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

  /* Present only for cards 01/02 — the two demos that exist. Undefined
     for 03–06, so everything below no-ops and those cards are unchanged. */
  const link = TOOL_ANCHORS[item.num];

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

  const cardInner = (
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
          /* Linked cards (01/02) read as clickable; toolkit.css sets
             cursor:default, so override only when there's a demo to jump
             to. Undefined for 03–06 leaves the resting cursor untouched. */
          cursor: link ? "pointer" : undefined,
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

          {/* Scenario quote — was hover-hidden over the (removed) mock
              thumbnail; now plain in-card type, visible to everyone. */}
          <p className="tk-card__scenario">{item.scenario}</p>

          {/* Body copy */}
          <p className="tk-card__desc">{item.body}</p>

          {/* Stage label — quiet mono text, deliberately not a chip.
              First / Next / Later / Researching: order, never dates. */}
          <p className="tk-card__stage">{item.stage}</p>
        </div>
      </motion.div>
  );

  /* Cards 01/02 wrap the tilt card in a native in-page anchor so the
     whole card jumps to its live demo. It's a plain <a href="#…"> sitting
     between the entrance-animation layer (tk-card-outer) and the tilt
     layer (tk-card) — the pointer handlers stay on the inner .tk-card, so
     tilt + entrance are untouched, and with no JS in the scroll path it
     degrades gracefully. Cards 03–06 (link === undefined) render the card
     exactly as before. */
  return (
    <motion.div
      {...cardVariants(index, reduced ?? false)}
      className="tk-card-outer"
    >
      {link ? (
        <a
          href={link.href}
          className="tk-card__link"
          aria-label={link.label}
          style={{
            display: "block",
            height: "100%",
            color: "inherit",
            textDecoration: "none",
            borderRadius: "var(--r-card-lg)",
          }}
        >
          {cardInner}
        </a>
      ) : (
        cardInner
      )}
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
            <ToolCard item={item} index={i} />
          </li>
        ))}
      </ul>

      {/* Honest-undated footnote — centred, quiet, under the grid */}
      <motion.p
        className="tk-footnote"
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.1 }}
      >
        {FEATURES.footnote}
      </motion.p>
    </section>
  );
}
