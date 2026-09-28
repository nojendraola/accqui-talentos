"use client";

import Link from "next/link";
import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Logo } from "@/components/ui/Logo";

type Surface = "rewards" | "events" | "business";

const links: ReadonlyArray<{ href: string; label: string; surface: Surface }> = [
  { href: "/rent-rewards", label: "Rent rewards", surface: "rewards" },
  { href: "/events", label: "Events", surface: "events" },
  { href: "/partners", label: "For businesses", surface: "business" },
];

export function MarketplaceNav({
  current,
  signInHref,
  joinHref,
}: {
  current: Surface;
  signInHref: string;
  joinHref: string;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <nav className="market-nav" aria-label="Accqui public navigation">
      <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
      <button
        className="market-nav__toggle"
        type="button"
        aria-expanded={open}
        aria-controls="market-navigation-menu"
        aria-label={open ? "Close navigation" : "Open navigation"}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <X size={22} aria-hidden /> : <Menu size={22} aria-hidden />}
      </button>
      <div id="market-navigation-menu" className="market-nav__menu" data-open={open || undefined}>
        <div className="market-nav__links">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={current === link.surface ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              {link.label}
            </Link>
          ))}
        </div>
        <div className="market-nav__actions">
          <Link href={signInHref} onClick={() => setOpen(false)}>Sign in</Link>
          <Link className="market-button market-button--ink" href={joinHref} onClick={() => setOpen(false)}>Join free</Link>
        </div>
      </div>
    </nav>
  );
}
