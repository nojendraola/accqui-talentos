"use client";

/**
 * ClosingMovement — Accqui's homepage closing arc.
 * Manifesto · Owe · Founder · CTA · Footer
 * Warm, activist, rallying — calm in tone, urgent in intent.
 * Lint-safe: motion values only in pointer handlers; whileInView for reveals;
 * no setState in effects; reduced-motion + touch respected throughout.
 */

import { useCallback } from "react";
import {
  motion,
  useMotionValue,
  useSpring,
  useReducedMotion,
} from "motion/react";
import Link from "next/link";
import { WaitlistForm } from "../WaitlistForm";
import { MANIFESTO, OWE, FOUNDER, CTA, FOOTER } from "../landingContent";
import { IMG } from "../landingImages";
import { legalLine } from "@/lib/legal";

/* ── Shared constants ─────────────────────────────────────── */
/* NOTE: per Directive §4.2 these should ultimately come from
   src/lib/play-motion.ts (shared module). That file is not yet
   created (owned by the motion-tokens agent). Values mirror the
   spec: EASE_OUT_EXPO + SPRINGS.snap + SPRINGS.magnetic. Migrate
   to imports once play-motion.ts lands. */

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
// SPRINGS.snap — success/spring overshoot reserved for confirm-only
const SPRING_FAST = { stiffness: 360, damping: 28, mass: 0.7 };

/* Colour cycling for OWE commitment badges — Play tokens via var()
   resolve inside .dsgn-play scope (which this component renders in). */
const COMMITMENT_ACCENTS = [
  { bg: "var(--blue)",  text: "var(--paper)" },
  { bg: "var(--coral)", text: "var(--paper)" },
  { bg: "var(--lime)",  text: "var(--ink)"   },
  { bg: "var(--blue)",  text: "var(--paper)" },
] as const;

/* ── Touch detection — safe to compute inline (no hook / no effect) ── */

function isCoarsePointer(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(pointer: coarse)").matches
  );
}

/* ═══════════════════════════════════════════════════════════════
   MANIFESTO SECTION
═══════════════════════════════════════════════════════════════ */

/**
 * Renders the manifesto text, emphasising certain words with an animated
 * coral underline that wipes in from left when the word enters the viewport.
 */
function ManifestoText({ text }: { text: string }) {
  // Split text into tokens, wrapping emphases in animated spans
  const emphases = new Set(MANIFESTO.emphases);

  // Build an array of {word, isEmphasis} segments preserving punctuation
  const tokens = text.split(/\b/);

  return (
    <p className="cm-manifesto__text" aria-label={text}>
      {tokens.map((token, i) => {
        if (emphases.has(token)) {
          return (
            <motion.span
              key={i}
              className="cm-manifesto__emphasis"
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, amount: 0.8 }}
            >
              {token}
              <motion.span
                className="cm-manifesto__underline"
                variants={{
                  hidden: { scaleX: 0 },
                  visible: {
                    scaleX: 1,
                    transition: { duration: 0.55, ease: EASE_OUT, delay: 0.1 },
                  },
                }}
                aria-hidden="true"
              />
            </motion.span>
          );
        }
        return <span key={i}>{token}</span>;
      })}
    </p>
  );
}

function ManifestoSection() {
  return (
    <section className="cm-manifesto play-section" id="philosophy" aria-label={MANIFESTO.label}>
      <motion.div
        className="cm-manifesto__inner"
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.15 }}
        transition={{ duration: 0.56, ease: EASE_OUT_EXPO }}
      >
        {/* Eyebrow — numbered (06, ClosingMovement is the 6th marketing section) */}
        <span
          className="play-eyebrow play-eyebrow--numbered cm-manifesto__eyebrow"
          data-num="06"
        >
          {MANIFESTO.label}
        </span>

        {/* Big coloured block */}
        <div className="cm-manifesto__block">
          <ManifestoText text={MANIFESTO.text} />
          <motion.p
            className="cm-manifesto__sign"
            initial={{ opacity: 0 }}
            whileInView={{ opacity: 1 }}
            viewport={{ once: true, amount: 0.5 }}
            transition={{ duration: 0.6, ease: EASE_OUT, delay: 0.35 }}
          >
            {MANIFESTO.sign}
          </motion.p>
        </div>

        {/* Story invitation — the testimony wall above renders its provenance
            note as plain text, so the /story door lives here instead. */}
        <motion.p
          className="cm-manifesto__story"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true, amount: 0.5 }}
          transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.2 }}
          /* cm-manifesto is a dark section; --muted fails contrast on ink.
             Alpha lives in the colour (not `opacity`) because whileInView
             animates the element's opacity to 1. */
          style={{ marginTop: 20, fontSize: 15, color: "color-mix(in srgb, var(--paper) 70%, transparent)" }}
        >
          {MANIFESTO.storyLine.lead}{" "}
          <Link
            href={MANIFESTO.storyLine.href}
            style={{
              color: "inherit",
              textDecorationLine: "underline",
              textUnderlineOffset: 3,
            }}
          >
            {MANIFESTO.storyLine.label}
          </Link>
        </motion.p>
      </motion.div>

      {/* Decorative lime rule */}
      <div className="cm-manifesto__rule" aria-hidden="true" />
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════════
   OWE SECTION — 4 numbered commitments, lively badges, hover pop
   (replaces the old "How it works"; keeps id="how" — nav + footer
   links target that anchor)
═══════════════════════════════════════════════════════════════ */

interface OweItemProps {
  item: (typeof OWE.items)[number];
  index: number;
}

function OweItem({ item, index }: OweItemProps) {
  const accent = COMMITMENT_ACCENTS[index];
  const reduced = useReducedMotion();

  const scale = useMotionValue(1);
  const sScale = useSpring(scale, SPRING_FAST);

  const handleEnter = useCallback(() => {
    if (!reduced && !isCoarsePointer()) scale.set(1.06);
  }, [reduced, scale]);

  const handleLeave = useCallback(() => {
    scale.set(1);
  }, [scale]);

  return (
    <motion.li
      className="cm-owe__item"
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.56, ease: EASE_OUT_EXPO, delay: index * 0.06 }}
    >
      {/* Number badge with spring pop on hover */}
      <motion.div
        className="cm-owe__badge"
        style={{ scale: sScale, background: accent.bg, color: accent.text }}
        onPointerEnter={handleEnter}
        onPointerLeave={handleLeave}
        aria-hidden="true"
      >
        {item.n}
      </motion.div>

      {/* Connector (hidden on last item via CSS) */}
      <div className="cm-owe__connector" aria-hidden="true" />

      <h3 className="cm-owe__item-title">
        {item.title[0]}&nbsp;{item.title[1]}
      </h3>
      <p className="cm-owe__item-body">{item.body}</p>
    </motion.li>
  );
}

function OweSection() {
  return (
    <section className="cm-owe" id="how" aria-label={OWE.heading}>
      <div className="play-section cm-owe__inner">
        <div className="cm-owe__header">
          <motion.span
            className="play-eyebrow"
            initial={{ opacity: 0 }}
            whileInView={{ opacity: 1 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
          >
            {OWE.eyebrow}
          </motion.span>

          <motion.h2
            className="play-h2 cm-owe__heading"
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.56, ease: EASE_OUT_EXPO, delay: 0.06 }}
          >
            {OWE.heading}
          </motion.h2>

          <motion.p
            className="cm-owe__lede"
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.56, ease: EASE_OUT_EXPO, delay: 0.12 }}
          >
            {OWE.lede}
          </motion.p>
        </div>

        <ol className="cm-owe__items" role="list">
          {OWE.items.map((item, i) => (
            <OweItem key={item.n} item={item} index={i} />
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════════
   FOUNDER SECTION — portrait, quote, body, warm + personal
═══════════════════════════════════════════════════════════════ */

function FounderSection() {
  /* REAL-FACTS SLOTS (landingContent doctrine): surname, photoSrc and
     historyLines render only when the founder supplies them — the page
     never shows placeholder facts. Pure derivation, safe in render. */
  const fullName = FOUNDER.surname
    ? `${FOUNDER.name} ${FOUNDER.surname}`
    : FOUNDER.name;

  return (
    <section className="cm-founder play-section" aria-label={FOUNDER.eyebrow}>
      <motion.span
        className="play-eyebrow"
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.45, ease: EASE_OUT }}
      >
        {FOUNDER.eyebrow}
      </motion.span>

      <div className="cm-founder__layout">
        {/* Portrait column */}
        <motion.div
          className="cm-founder__portrait-col"
          initial={{ opacity: 0, x: -24 }}
          whileInView={{ opacity: 1, x: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.56, ease: EASE_OUT_EXPO, delay: 0.06 }}
        >
          <div className="cm-founder__frame">
            {FOUNDER.photoSrc ? (
              /* Real photograph, founder-supplied — alt names the person. */
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={FOUNDER.photoSrc}
                alt={fullName}
                className="cm-founder__portrait"
                loading="lazy"
                width={900}
                height={900}
              />
            ) : (
              /* Placeholder monogram, not a photograph — the alt must not
                 claim otherwise. The real photo lands via FOUNDER.photoSrc. */
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={IMG.founder}
                alt=""
                role="presentation"
                className="cm-founder__portrait"
                loading="lazy"
                width={900}
                height={900}
              />
            )}
          </div>
          {/* Playful initial badge */}
          <div className="cm-founder__initial-badge" aria-hidden="true">
            {FOUNDER.initial}
          </div>
          {/* Coral accent blob */}
          <div className="cm-founder__blob" aria-hidden="true" />
        </motion.div>

        {/* Copy column */}
        <motion.div
          className="cm-founder__copy"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.56, ease: EASE_OUT_EXPO, delay: 0.12 }}
        >
          {/* Pull-quote — the founder's own sentence (FOUNDER.quote),
              no longer recycled testimony. */}
          <blockquote className="cm-founder__quote">
            {FOUNDER.quote}
          </blockquote>
          <p className="cm-founder__body">{FOUNDER.body}</p>

          {/* True renting-history lines — quiet list, founder-supplied.
              Empty array ⇒ nothing renders. Never placeholder lines. */}
          {FOUNDER.historyLines.length > 0 && (
            <ul className="cm-founder__history" role="list">
              {FOUNDER.historyLines.map((line) => (
                <li key={line} className="cm-founder__history-line">
                  {line}
                </li>
              ))}
            </ul>
          )}

          <div className="cm-founder__sig">
            {/* Surname renders only when supplied (real-facts slot). */}
            <span className="cm-founder__name">{fullName}</span>
            <span className="cm-founder__role">{FOUNDER.role}</span>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════════
   CTA SECTION — rallying finish, prominent waitlist
═══════════════════════════════════════════════════════════════ */

function CtaSection() {
  return (
    <section className="cm-cta" id="join" aria-label="Join the movement">
      {/* Decorative blobs */}
      <div className="cm-cta__blob cm-cta__blob--1" aria-hidden="true" />
      <div className="cm-cta__blob cm-cta__blob--2" aria-hidden="true" />

      <div className="cm-cta__inner">
        {/* Eyebrow */}
        <motion.span
          className="cm-cta__eyebrow"
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: 0.5, ease: EASE_OUT }}
        >
          Join the movement
        </motion.span>

        {/* Heading — line 1 weight 500, line 2 italic 600 + accent
            (directive §6.7). Italic "on the record." preserved per §9. */}
        <motion.h2
          className="cm-cta__heading"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.56, ease: EASE_OUT_EXPO, delay: 0.06 }}
        >
          <span className="cm-cta__heading-line">{CTA.heading[0]}</span>{" "}
          <em className="cm-cta__heading-em">{CTA.heading[1]}</em>
        </motion.h2>

        {/* Body */}
        <motion.p
          className="cm-cta__body"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.56, ease: EASE_OUT_EXPO, delay: 0.12 }}
        >
          {CTA.body}
        </motion.p>

        {/* Waitlist form — styled via descendant CSS in closing.css */}
        <motion.div
          className="cm-cta__form-wrap"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.56, ease: EASE_OUT_EXPO, delay: 0.18 }}
        >
          <WaitlistForm />
        </motion.div>

        {/* Quiet city line under the form — the non-Leeds dead end,
            turned into participation. */}
        <motion.p
          className="cm-cta__city"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.24 }}
          /* cm-cta is a dark section; a bare <p> would inherit page ink.
             Matches cm-cta__body (paper at 0.7); alpha lives in the colour
             because whileInView animates the element's opacity to 1. */
          style={{
            marginTop: 14,
            fontSize: 15,
            maxWidth: 480,
            color: "color-mix(in srgb, var(--paper) 70%, transparent)",
          }}
        >
          {CTA.cityLine}
        </motion.p>

        {/* Quiet build-the-team line under the city line */}
        <motion.p
          className="cm-cta__build"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.28 }}
          /* Same dark-section colour rule as cm-cta__city above. */
          style={{ marginTop: 0, fontSize: 15, color: "color-mix(in srgb, var(--paper) 70%, transparent)" }}
        >
          {CTA.build.lead}{" "}
          <Link
            href={CTA.build.href}
            style={{
              color: "inherit",
              textDecorationLine: "underline",
              textUnderlineOffset: 3,
            }}
          >
            {CTA.build.label}
          </Link>
        </motion.p>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════════
   FOOTER
═══════════════════════════════════════════════════════════════ */

function FooterSection() {
  return (
    <footer className="cm-footer">
      <div className="cm-footer__top">
        {/* Brand + blurb — using the wide horizontal lockup as the footer's
            signature. Bigger, more confident brand statement than the small
            icon + text combo it replaces. Constrained max-width keeps it
            readable on narrow viewports. */}
        <div className="cm-footer__brand-col">
          <div className="cm-footer__wordmark" style={{ display: "block", marginBottom: 16 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-wide-480.png"
              alt={FOOTER.brand}
              width={200}
              height={100}
              style={{ display: "block", maxWidth: 200, height: "auto" }}
            />
          </div>
          <p className="cm-footer__blurb">{FOOTER.blurb}</p>
        </div>

        {/* Link columns */}
        {FOOTER.columns.map((col) => (
          <div key={col.heading} className="cm-footer__col">
            <h3 className="cm-footer__col-heading">{col.heading}</h3>
            <ul className="cm-footer__col-links">
              {col.links.map((link) => (
                <li key={link.label}>
                  <Link href={link.href} className="cm-footer__link">
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {/* Bottom bar — copyright line plus the statutory trading
          disclosure (renders only the identity fields that are real). */}
      <div className="cm-footer__bottom">
        <span className="cm-footer__copy">
          {FOOTER.bottomLeft}
          <br />
          {legalLine()}
        </span>
        <a
          href={`mailto:${FOOTER.bottomRight}`}
          className="cm-footer__email"
        >
          {FOOTER.bottomRight}
        </a>
      </div>
    </footer>
  );
}

/* ═══════════════════════════════════════════════════════════════
   ROOT EXPORT
═══════════════════════════════════════════════════════════════ */

export function ClosingMovement() {
  return (
    <div className="play-closing">
      <ManifestoSection />
      <OweSection />
      <FounderSection />
      <CtaSection />
      <FooterSection />
    </div>
  );
}
