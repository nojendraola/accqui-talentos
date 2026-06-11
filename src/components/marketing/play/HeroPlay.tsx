"use client";

/**
 * HeroPlay — standalone stickCanvasy nav + full hero section for the "play" design.
 *
 * Exports: HeroPlay (default + named)
 *
 * Interactions:
 *  • Canvas field   — 55 drifting dots/lines that repel from the pointer.
 *                     Pure rAF + refs, zero setState. Paused when off-screen
 *                     (IntersectionObserver) or tab hidden (visibilitychange).
 *                     Hidden on prefers-reduced-motion and coarse-pointer devices.
 *  • Headline words — Framer whileHover lift/wobble (motion.span).
 *  • Magnetic CTAs  — buttons drift toward the cursor via useMotionValue +
 *                     useSpring set in pointer handlers (no setState in effects).
 *  • CountUp stats  — DOM writes via refs, triggered once on inView.
 *  • Scroll cue     — bouncing chevron, CSS-animated, reduced-motion aware.
 *  • StickCanvasy nav     — frosted-glass on scroll (DOM class toggle via ref).
 */

import { useRef, useEffect, useCallback, type PointerEvent as ReactPointerEvent } from "react";
import { motion, useMotionValue, useSpring, useReducedMotion } from "motion/react";
import Link from "next/link";
import { CountUp } from "../CountUp";
import { CursorGlow } from "../extreme/CursorGlow";
import { WaitlistForm } from "../WaitlistForm";
import { NAV, HERO } from "../landingContent";

/* ─── Constants ──────────────────────────────────────────────────── */
// NOTE: When src/lib/play-motion.ts ships (see directives §4.2), replace
// these locals with: import { EASE_OUT, SPRINGS } from "@/lib/play-motion";
// Values here are intentionally aligned with the shared motion vocabulary.

const SPRING = { stiffness: 380, damping: 26, mass: 0.55 }; // SPRINGS.magnetic
const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

// Magnetic delta — reduced from 0.28 → 0.18 per directive (subtler pull).
const MAG_DELTA = 0.18;

/* ─── Stat parsing ───────────────────────────────────────────────── */

interface ParsedStat {
  prefix: string;
  value: number;
  decimals: number;
  suffix: string;
}

function parseStat(raw: string): ParsedStat {
  // "11M"  → { prefix:"", value:11, decimals:0, suffix:"M" }
  // "£5.5bn" → { prefix:"£", value:5.5, decimals:1, suffix:"bn" }
  // "1%"   → { prefix:"", value:1, decimals:0, suffix:"%" }
  const prefix = raw.startsWith("£") ? "£" : "";
  const stripped = raw.replace("£", "");
  const match = stripped.match(/^([\d.]+)([A-Za-z%]*)$/);
  if (!match) return { prefix, value: 0, decimals: 0, suffix: "" };
  const num = parseFloat(match[1]);
  return {
    prefix,
    value: num,
    decimals: match[1].includes(".") ? 1 : 0,
    suffix: match[2] ?? "",
  };
}

/* ══════════════════════════════════════════════════════════════════
   CANVAS — drifting dots that repel from the pointer
   Pure DOM: refs + rAF only. Zero React state.
   Paused when off-screen (IntersectionObserver) or tab hidden.
══════════════════════════════════════════════════════════════════ */

function HeroCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Skip on reduced-motion or coarse-pointer (touch) devices
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(pointer: coarse)").matches) {
      canvas.style.display = "none";
      return;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Canvas API requires real rgb strings — it can't read CSS custom properties.
    // These mirror the Play tokens --blue / --coral / --lime / --ink at 45% alpha.
    // If the design palette changes, update these literals in sync with play-base.css.
    const COLORS = ["#2D5BFF", "#FF4D6D", "#C6F24E", "rgba(17,17,17,0.45)"];
    const COUNT = 55;
    // Quieter dot field per design directive (REPEL_R 115→80, LINE_DIST 130→90).
    const REPEL_R = 80;
    const REPEL_F = 0.42;
    const RETURN_F = 0.052;
    const FRICTION = 0.81;
    const LINE_DIST = 90;

    interface Dot {
      x: number; y: number;
      ox: number; oy: number;
      vx: number; vy: number;
      r: number;
      color: string;
    }

    let W = 0;
    let H = 0;
    let raf = 0;
    let running = false;
    let mouseX = -9999;
    let mouseY = -9999;
    const dots: Dot[] = [];

    function seed() {
      const dpr = window.devicePixelRatio || 1;
      W = canvas!.width = canvas!.offsetWidth * dpr;
      H = canvas!.height = canvas!.offsetHeight * dpr;
      dots.length = 0;
      for (let i = 0; i < COUNT; i++) {
        const ox = Math.random() * W;
        const oy = Math.random() * H;
        dots.push({
          x: ox, y: oy, ox, oy,
          vx: 0, vy: 0,
          r: (Math.random() * 3.5 + 1.8) * dpr,
          color: COLORS[Math.floor(Math.random() * COLORS.length)],
        });
      }
    }

    function tickCanvas() {
      if (!running) return;
      ctx!.clearRect(0, 0, W, H);
      const dpr = window.devicePixelRatio || 1;
      const mx = mouseX * dpr;
      const my = mouseY * dpr;

      for (const d of dots) {
        const dx = d.x - mx;
        const dy = d.y - my;
        const dist2 = dx * dx + dy * dy;
        const rr = REPEL_R * dpr;

        if (dist2 < rr * rr) {
          const dist = Math.sqrt(dist2);
          const force = (1 - dist / rr) * REPEL_F;
          d.vx += (dx / dist) * force * 11;
          d.vy += (dy / dist) * force * 11;
        }

        d.vx += (d.ox - d.x) * RETURN_F;
        d.vy += (d.oy - d.y) * RETURN_F;
        d.vx *= FRICTION;
        d.vy *= FRICTION;
        d.x += d.vx;
        d.y += d.vy;

        ctx!.beginPath();
        ctx!.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx!.fillStyle = d.color;
        ctx!.globalAlpha = 0.52;
        ctx!.fill();
      }

      // Connecting lines between nearby pairs
      const ld = LINE_DIST * dpr;
      ctx!.lineWidth = 1 * dpr;
      for (let i = 0; i < dots.length; i++) {
        for (let j = i + 1; j < dots.length; j++) {
          const ddx = dots[i].x - dots[j].x;
          const ddy = dots[i].y - dots[j].y;
          const d2 = ddx * ddx + ddy * ddy;
          if (d2 < ld * ld) {
            ctx!.globalAlpha = 0.09 * (1 - Math.sqrt(d2) / ld);
            ctx!.beginPath();
            ctx!.moveTo(dots[i].x, dots[i].y);
            ctx!.lineTo(dots[j].x, dots[j].y);
            ctx!.strokeStyle = "#2D5BFF";
            ctx!.stroke();
          }
        }
      }

      ctx!.globalAlpha = 1;
      raf = requestAnimationFrame(tickCanvas);
    }

    function start() {
      if (running) return;
      running = true;
      tickCanvas();
    }

    function pause() {
      running = false;
      cancelAnimationFrame(raf);
    }

    seed();

    // Pause when scrolled off-screen
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) { start(); } else { pause(); } },
      { threshold: 0 }
    );
    observer.observe(canvas);

    // Pause when tab is hidden
    const onVisibility = () => { if (document.hidden) { pause(); } else { start(); } };
    document.addEventListener("visibilitychange", onVisibility);

    const onResize = () => seed();
    const onMove = (e: MouseEvent) => {
      const rect = canvas!.getBoundingClientRect();
      mouseX = e.clientX - rect.left;
      mouseY = e.clientY - rect.top;
    };
    const onLeave = () => { mouseX = -9999; mouseY = -9999; };

    window.addEventListener("resize", onResize);
    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("mouseleave", onLeave);

    return () => {
      pause();
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", onResize);
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="play-hero__canvas"
      aria-hidden="true"
    />
  );
}

/* ══════════════════════════════════════════════════════════════════
   MAGNETIC BUTTON — drifts toward cursor via motion values
   No setState in handlers or effects.
   isTouch is read lazily in the pointer handler to avoid window
   access during SSR and to sidestep react-hooks/set-state-in-effect.
══════════════════════════════════════════════════════════════════ */

interface MagProps {
  href: string;
  className?: string;
  children: React.ReactNode;
}

function MagneticLink({ href, className = "", children }: MagProps) {
  const reduced = useReducedMotion();

  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(mx, SPRING);
  const sy = useSpring(my, SPRING);

  const ref = useRef<HTMLAnchorElement>(null);

  const onMove = useCallback(
    (e: ReactPointerEvent<HTMLAnchorElement>) => {
      // Pointer-coarse check is safe here: this handler only fires in the browser.
      if (reduced || window.matchMedia("(pointer: coarse)").matches) return;
      const rect = ref.current?.getBoundingClientRect();
      if (!rect) return;
      mx.set((e.clientX - (rect.left + rect.width / 2)) * MAG_DELTA);
      my.set((e.clientY - (rect.top + rect.height / 2)) * MAG_DELTA);
    },
    [reduced, mx, my]
  );

  const onLeave = useCallback(() => {
    mx.set(0);
    my.set(0);
  }, [mx, my]);

  return (
    <Link
      href={href}
      ref={ref}
      className={`play-mag ${className}`}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
    >
      <motion.span className="play-mag__inner" style={{ x: sx, y: sy }}>
        {children}
      </motion.span>
    </Link>
  );
}

/* ══════════════════════════════════════════════════════════════════
   NAV — stickCanvasy, frosted-glass on scroll
   Scroll state tracked via DOM ref (no setState).
══════════════════════════════════════════════════════════════════ */

function PlayNav() {
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const onScroll = () => {
      nav.classList.toggle("play-nav--scrolled", window.scrollY > 24);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <motion.nav
      ref={navRef}
      className="play-nav"
      aria-label="Main navigation"
      initial={{ opacity: 0, y: -16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.48, ease: EASE_OUT }}
    >
      <div className="play-nav__inner">
        {/* Wordmark — icon + lockup. The icon is a tiny app-style square
            so the nav reads as a real brand mark, not just typography. */}
        <Link href="/" className="play-nav__brand" aria-label="Accqui home" style={{ display: "inline-flex", alignItems: "center", gap: 10, textDecoration: "none" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon.svg" alt="" aria-hidden width={28} height={28} style={{ display: "block", borderRadius: 6 }} />
          <span>{NAV.brand}.</span>
        </Link>

        {/* Links */}
        <ul className="play-nav__links" role="list">
          {NAV.links.map((link) => (
            <li key={link.label}>
              <a href={link.href} className="play-nav__link">
                {link.label}
              </a>
            </li>
          ))}
        </ul>

        {/* Right side: secondary Sign-in link + primary magnetic CTA. The
            sign-in link is a quiet text-style link so the primary CTA still
            dominates, but returning applicants now have a clear entry to
            their portal that doesn't compete visually with the waitlist CTA. */}
        <div className="play-nav__actions">
          <Link
            href={NAV.signIn.href}
            className="play-nav__signin"
            aria-label="Sign in to your portal"
          >
            {NAV.signIn.label}
          </Link>
          <MagneticLink
            href={NAV.cta.href}
            className="play-btn play-btn-primary play-nav__cta"
          >
            {NAV.cta.label}
          </MagneticLink>
        </div>
      </div>
    </motion.nav>
  );
}

/* ══════════════════════════════════════════════════════════════════
   HERO — canvas + animated headline + magnetic CTAs + stat chips
══════════════════════════════════════════════════════════════════ */

function PlayHero() {
  const reduced = useReducedMotion();

  // Staggered word animation — tightened per directive:
  // lift 52 → 24 (confident motion), stagger 0.07 → 0.05.
  function wordAnim(delay: number) {
    if (reduced) return {};
    return {
      initial: { opacity: 0, y: 24, rotate: -2 },
      animate: { opacity: 1, y: 0, rotate: 0 },
      transition: { duration: 0.56, ease: EASE_OUT, delay },
    } as const;
  }

  return (
    /* Phase 5 audit fix (WCAG 2.4.6): "Hero" was a generic non-descriptive
       landmark name. Now uses aria-labelledby pointing to the actual h1 so
       AT users navigating by landmark hear the page's real headline.
       Group 8 fix (audit A10): id="hero-content" is the target of the
       DesignPlay skip-link so keyboard users land at the start of the
       hero (above the h1) rather than past it. */
    <header
      id="hero-content"
      className="play-hero"
      aria-labelledby="hero-headline"
    >
      <HeroCanvas />

      <div className="play-hero__inner">
        {/* ── Tag badge ── */}
        <motion.div
          className="play-hero__tag"
          initial={reduced ? undefined : { opacity: 0, scale: 0.82 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.38, ease: EASE_OUT }}
        >
          <span className="play-hero__tag-dot" aria-hidden="true" />
          {HERO.tag}
        </motion.div>

        {/* ── Headline ── */}
        <h1
          id="hero-headline"
          className="play-hero__h1"
          aria-label={`${HERO.headline.lead} ${HERO.headline.strike}. ${HERO.headline.afterLead} ${HERO.headline.accent}`}
        >
          {/* "Renting in Britain is" */}
          <motion.span className="play-hero__word" {...wordAnim(0.05)}>
            {HERO.headline.lead}
          </motion.span>{" "}

          {/* "broken" — coral hand-drawn strikethrough */}
          <motion.span
            className="play-hero__word play-hero__strike-wrap"
            {...wordAnim(0.10)}
            whileHover={reduced ? {} : { y: -6, rotate: 1 }}
            transition={{ type: "spring", stiffness: 450, damping: 22 }}
          >
            <span className="play-hero__strike" aria-hidden="true">
              {HERO.headline.strike}
            </span>
            {/* Hand-drawn wobble path */}
            <svg
              className="play-hero__scribble"
              viewBox="0 0 160 18"
              aria-hidden="true"
              preserveAspectRatio="none"
            >
              <path
                d="M3 11 Q20 4 40 12 Q62 18 82 9 Q104 2 124 12 Q140 18 157 10"
                stroke="currentColor"
                strokeWidth="4"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </motion.span>

          {/* Line break */}
          <br />

          {/* "We're" */}
          <motion.span
            className="play-hero__word"
            {...wordAnim(0.15)}
            whileHover={reduced ? {} : { y: -4, rotate: -1 }}
            transition={{ type: "spring", stiffness: 380, damping: 20 }}
          >
            {HERO.headline.afterLead}
          </motion.span>{" "}

          {/* "fixing it." — electric blue */}
          <motion.span
            className="play-hero__word play-hero__accent"
            {...wordAnim(0.20)}
            whileHover={reduced ? {} : { y: -8, scale: 1.03, rotate: 0.5 }}
            transition={{ type: "spring", stiffness: 420, damping: 18 }}
          >
            {HERO.headline.accent}
          </motion.span>
        </h1>

        {/* ── Standfirst ── */}
        <motion.p
          className="play-hero__stand"
          initial={reduced ? undefined : { opacity: 0, y: 22 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.62, ease: EASE_OUT, delay: 0.38 }}
        >
          {HERO.standfirst}
        </motion.p>

        {/* ── CTAs — inline waitlist capture + story link ── */}
        <motion.div
          className="play-hero__ctas"
          initial={reduced ? undefined : { opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: EASE_OUT, delay: 0.52 }}
        >
          {/* Primary action — email-only waitlist capture, embedded so the
              first door needs no navigation. `compact` is the email-only,
              small variant of WaitlistForm. The max-width cap stops the
              centred hero column sizing this block to max-content and
              overflowing small screens (40px = the inner's side padding). */}
          <div
            className="play-hero__waitlist"
            style={{ maxWidth: "calc(100vw - 40px)" }}
          >
            <WaitlistForm compact />
          </div>
          <MagneticLink
            href={HERO.ctaSecondary.href}
            className="play-btn play-btn-ghost"
          >
            {HERO.ctaSecondary.label}
          </MagneticLink>
        </motion.div>

        {/* ── Tertiary — quiet build-the-team door, hero small print ── */}
        <motion.p
          className="play-hero__tertiary"
          initial={reduced ? undefined : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6, ease: EASE_OUT, delay: 0.6 }}
          style={{ marginTop: 16, fontSize: 14 }}
        >
          <Link
            href={HERO.ctaTertiary.href}
            style={{
              color: "var(--muted)",
              textDecorationLine: "underline",
              textUnderlineOffset: 3,
            }}
          >
            {HERO.ctaTertiary.label}
          </Link>
        </motion.p>

        {/* ── Stats row ──
            3-column grid with a single hairline rule above. Stat values render
            in JetBrains Mono with tabular figures so the digits don't jitter
            while CountUp is counting. Stat labels render in mono uppercase.
            Replaces the old per-stat dividers (cleaner, more editorial). */}
        <motion.div
          className="play-hero__stats"
          initial={reduced ? undefined : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: EASE_OUT, delay: 0.66 }}
          aria-label="Key statistics"
        >
          {HERO.stats.map((stat) => {
            const p = parseStat(stat.value);
            return (
              <div key={stat.label} className="play-hero__stat">
                <span className="play-hero__stat-val" aria-label={`${stat.value} — ${stat.label}`}>
                  <CountUp
                    prefix={p.prefix}
                    value={p.value}
                    decimals={p.decimals}
                    suffix={p.suffix}
                    duration={2}
                  />
                </span>
                <span className="play-hero__stat-lbl">{stat.label}</span>
              </div>
            );
          })}
        </motion.div>

        {/* ── Scroll cue — decorative, not interactive ── */}
        <div className="play-hero__scroll-cue" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </div>
      </div>
    </header>
  );
}

/* ══════════════════════════════════════════════════════════════════
   ROOT EXPORT — fragment: CursorGlow + Nav + Hero
══════════════════════════════════════════════════════════════════ */

export function HeroPlay() {
  return (
    <>
      <CursorGlow color="var(--blue)" />
      <PlayNav />
      <PlayHero />
    </>
  );
}

export default HeroPlay;
