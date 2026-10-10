"use client";

import { browserPublicProductHref } from "@/lib/public-navigation";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Menu,
  Pause,
  Play,
  X,
} from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { RentWorld } from "./RentWorld";

export function HomeMotion({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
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
      className={`rewards-home ${className}`}
      ref={root}
      data-motion={paused ? "paused" : "playing"}
    >
      <RentWorld paused={paused} />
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
        <Logo
          variant="wordmark"
          tone="paper"
          size="lg"
          ariaLabel="Accqui home"
        />
        <div className="rh-nav__links">
          <Link href={browserPublicProductHref("rewards", "/rent-rewards")}>Rent rewards</Link>
          <Link href={browserPublicProductHref("main", "/events")}>Events</Link>
          <Link href="#how-it-works">How it works</Link>
          <Link href={browserPublicProductHref("rewards", "/partners")}>For businesses</Link>
        </div>
        <div className="rh-nav__actions">
          <Link href={browserPublicProductHref("rewards", "/rent-rewards#get-the-app")}>App information</Link>
          <Link
            className="rh-button rh-button--small"
            href={browserPublicProductHref("rewards", "/rent-rewards#get-the-app")}
          >
            App availability <ArrowRight size={14} aria-hidden="true" />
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
          <Link href={browserPublicProductHref("rewards", "/rent-rewards")} onClick={() => setOpen(false)}>
            Rent rewards
          </Link>
          <Link href={browserPublicProductHref("main", "/events")} onClick={() => setOpen(false)}>
            Events · £0 booking fee
          </Link>
          <Link href="#how-it-works" onClick={() => setOpen(false)}>
            How it works
          </Link>
          <Link href={browserPublicProductHref("rewards", "/partners")} onClick={() => setOpen(false)}>
            For businesses
          </Link>
          <Link href={browserPublicProductHref("rewards", "/rent-rewards#get-the-app")}>App information</Link>
        </div>
      )}
    </header>
  );
}

export function TicketExample() {
  return (
    <div className="rh-ticket-demo" data-reveal>
      <div className="rh-ticket-demo__label">THE DIFFERENCE, IN NUMBERS</div>
      <div className="rh-demo-ticket">
        <div className="rh-demo-ticket__poster">
          <Logo variant="wordmark" tone="ink" size="md" asLink={false} />
          <span>EVENTS / PRICE EXAMPLE</span>
          <strong>
            Your ticket.
            <br />
            No Accqui booking fee.
          </strong>
        </div>
        <div className="rh-demo-ticket__stub">
          <span>ILLUSTRATIVE TICKET</span>
          <span>NOT FOR ENTRY</span>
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
          <div
            className="rh-demo-ticket__total"
            aria-live="polite"
            aria-atomic="true"
          >
            <span>Example total</span>
            <strong>£24.00</strong>
          </div>
        </div>

      </div>
      <p className="rh-ticket-demo__disclaimer">
        This is a price example, not an event for sale.
        <br />
        Published event details and the final ticket price apply. Rent credit
        is for approved discounts at participating businesses.
      </p>
    </div>
  );
}
