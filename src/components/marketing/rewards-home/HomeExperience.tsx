"use client";

import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent,
} from "react";
import {
  ArrowRight,
  Check,
  Menu,
  Pause,
  Play,
  Sparkles,
  Ticket,
  X,
} from "lucide-react";
import { Logo } from "@/components/ui/Logo";

export function HomeMotion({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const observers: IntersectionObserver[] = [];
    const animations = new Set<Animation>();
    function setup() {
      observers.forEach((observer) => observer.disconnect());
      observers.length = 0;
      animations.forEach((animation) => animation.cancel());
      animations.clear();
      if (!element || paused || preference.matches) return;
      // Progressive enhancement: content remains visible without JavaScript.
      const reveals = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            const animation = entry.target.animate(
              [
                { opacity: 0, transform: "translateY(24px)" },
                { opacity: 1, transform: "translateY(0)" },
              ],
              { duration: 650, easing: "cubic-bezier(.2,.7,.2,1)" },
            );
            animations.add(animation);
            animation.onfinish = () => animations.delete(animation);
            reveals.unobserve(entry.target);
          });
        },
        { threshold: 0.08 },
      );
      element
        .querySelectorAll("[data-reveal]")
        .forEach((node) => reveals.observe(node));
      observers.push(reveals);
      const scene = element.querySelector(".rh-sculpture");
      if (scene) {
        const visibility = new IntersectionObserver(([entry]) =>
          scene.classList.toggle("is-offscreen", !entry.isIntersecting),
        );
        visibility.observe(scene);
        observers.push(visibility);
      }
    }
    setup();
    preference.addEventListener("change", setup);
    return () => {
      observers.forEach((observer) => observer.disconnect());
      animations.forEach((animation) => animation.cancel());
      preference.removeEventListener("change", setup);
    };
  }, [paused]);
  return (
    <div
      className="rewards-home"
      ref={root}
      data-motion={paused ? "paused" : "playing"}
    >
      {children}
      <button
        className="rh-motion-toggle"
        onClick={() => setPaused(!paused)}
        aria-pressed={paused}
        aria-label={paused ? "Resume page animations" : "Pause page animations"}
      >
        {paused ? (
          <Play size={13} aria-hidden="true" />
        ) : (
          <Pause size={13} aria-hidden="true" />
        )}
        <span>{paused ? "Motion off" : "Motion on"}</span>
      </button>
    </div>
  );
}

export function HomeNavigation() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
      }
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);
  return (
    <header className="rh-header">
      <nav className="rh-nav" aria-label="Main navigation">
        <Logo variant="wordmark" tone="ink" size="lg" ariaLabel="Accqui home" />
        <div className="rh-nav__links">
          <Link href="/rent-rewards">Rent rewards</Link>
          <Link href="#events">
            Events <span>£0 fees</span>
          </Link>
          <Link href="#how-it-works">How it works</Link>
          <Link href="/partners">For businesses</Link>
        </div>
        <div className="rh-nav__actions">
          <Link href="/auth/signin?next=/app">Sign in</Link>
          <Link
            className="rh-button rh-button--small"
            href="/auth/signup?next=/app"
          >
            Join free <ArrowRight size={14} aria-hidden="true" />
          </Link>
          <button
            ref={toggle}
            className="rh-menu-toggle"
            aria-expanded={open}
            aria-controls="rh-mobile-menu"
            aria-label={open ? "Close navigation" : "Open navigation"}
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </nav>
      {open && (
        <div className="rh-mobile-menu" id="rh-mobile-menu">
          <Link href="/rent-rewards" onClick={() => setOpen(false)}>
            Rent rewards
          </Link>
          <Link href="#events" onClick={() => setOpen(false)}>
            Events · £0 booking fee
          </Link>
          <Link href="#how-it-works" onClick={() => setOpen(false)}>
            How it works
          </Link>
          <Link href="/partners" onClick={() => setOpen(false)}>
            For businesses
          </Link>
          <Link href="/auth/signin?next=/app">Sign in</Link>
        </div>
      )}
    </header>
  );
}

export function RewardsSculpture() {
  const scene = useRef<HTMLDivElement>(null);
  const frame = useRef<number>(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  function tilt(event: PointerEvent<HTMLDivElement>) {
    if (
      event.pointerType !== "mouse" ||
      !scene.current ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      scene.current.closest('[data-motion="paused"]')
    )
      return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width - 0.5) * 9;
    const y = ((event.clientY - rect.top) / rect.height - 0.5) * -7;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      scene.current?.style.setProperty("--scene-x", `${x}deg`);
      scene.current?.style.setProperty("--scene-y", `${y}deg`);
    });
  }
  function reset() {
    cancelAnimationFrame(frame.current);
    scene.current?.style.setProperty("--scene-x", "0deg");
    scene.current?.style.setProperty("--scene-y", "0deg");
  }
  return (
    <div
      className="rh-sculpture"
      ref={scene}
      onPointerMove={tilt}
      onPointerLeave={reset}
      aria-label="Illustration of rent becoming rewards and event savings"
    >
      <div className="rh-sculpture__grid" aria-hidden="true" />
      <div
        className="rh-sculpture__orbit rh-sculpture__orbit--one"
        aria-hidden="true"
      />
      <div
        className="rh-sculpture__orbit rh-sculpture__orbit--two"
        aria-hidden="true"
      />
      <span className="rh-sculpture__caption">A LITTLE MORE. ALL YOURS.</span>
      <div className="rh-sculpture__depth">
        <div className="rh-member-card">
          <div className="rh-member-card__shine" aria-hidden="true" />
          <div className="rh-member-card__top">
            <Logo
              variant="wordmark"
              tone="paper"
              size="md"
              asLink={false}
              ariaLabel="Accqui"
            />
            <span>RENT REWARDS</span>
          </div>
          <div className="rh-member-card__body">
            <span>Your everyday, upgraded.</span>
            <strong>
              More starts
              <br />
              at home.
            </strong>
          </div>
          <div className="rh-member-card__bottom">
            <span>MEMBER POSSIBILITIES</span>
            <Sparkles size={21} aria-hidden="true" />
          </div>
        </div>
        <div className="rh-sculpture__confirmation">
          <span>
            <Check size={17} aria-hidden="true" />
          </span>
          <div>
            <strong>Rent confirmed</strong>
            <small>Your next good thing starts here.</small>
          </div>
        </div>
        <div className="rh-coin rh-coin--back" aria-hidden="true">
          <span>✦</span>
        </div>
        <div className="rh-coin rh-coin--front" aria-hidden="true">
          <span>✦</span>
        </div>
        <div className="rh-mini-ticket">
          <div>
            <Ticket size={19} aria-hidden="true" />
            <span>LESS FEE. MORE FEELING.</span>
          </div>
          <strong>
            Good times
            <br />
            are calling.
          </strong>
          <footer>
            <span>ACCQUI / EVENTS</span>
            <b>
              £0 <small>booking fee</small>
            </b>
          </footer>
        </div>
        <div className="rh-sculpture__spark" aria-hidden="true">
          ✳
        </div>
      </div>
      <p className="rh-sculpture__note">
        A world of possibilities. Illustration, not an account balance.
      </p>
    </div>
  );
}

export function TicketExample() {
  const [usePoints, setUsePoints] = useState(true);
  return (
    <div className="rh-ticket-demo" data-reveal>
      <div className="rh-ticket-demo__halo" aria-hidden="true" />
      <div className="rh-ticket-demo__label">
        <span /> SEE WHAT YOUR POINTS COULD DO
      </div>
      <div className="rh-demo-ticket">
        <div className="rh-demo-ticket__poster">
          <span>ACCQUI / AFTER HOURS</span>
          <strong>
            Make it
            <br />
            <em>a night.</em>
          </strong>
          <div className="rh-poster-orb" aria-hidden="true" />
          <span className="rh-poster-caption">
            GOOD COMPANY. GREAT MEMORIES.
          </span>
        </div>
        <div className="rh-demo-ticket__stub">
          <span>ILLUSTRATIVE TICKET</span>
          <span>01 / ADMIT GOOD TIMES</span>
        </div>
        <div className="rh-demo-ticket__price">
          <div>
            <span>Ticket price</span>
            <b>£24.00</b>
          </div>
          <div>
            <span>Accqui booking fee</span>
            <b className="rh-zero">£0.00</b>
          </div>
          <div>
            <span>Points saving</span>
            <b>{usePoints ? "−£5.00" : "£0.00"}</b>
          </div>
          <div
            className="rh-demo-ticket__total"
            aria-live="polite"
            aria-atomic="true"
          >
            <span>Example total</span>
            <strong>{usePoints ? "£19.00" : "£24.00"}</strong>
          </div>
        </div>
        <button
          className="rh-demo-switch"
          role="switch"
          aria-checked={usePoints}
          onClick={() => setUsePoints(!usePoints)}
        >
          <span>
            <Sparkles size={17} aria-hidden="true" /> Apply 1,000 example points
          </span>
          <i aria-hidden="true">
            <b />
          </i>
        </button>
      </div>
      <p className="rh-ticket-demo__disclaimer">
        Try the switch. This is an example, not an event for sale.
        <br />
        Actual savings depend on eligibility, available points and the final
        quote.
      </p>
    </div>
  );
}
