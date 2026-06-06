"use client";

import { useEffect, useRef, useState } from "react";

export function MarketingNav() {
  const [open, setOpen] = useState(false);
  const navRef = useRef<HTMLElement | null>(null);

  // ESC closes the mobile menu
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className={`nav${open ? " open" : ""}`} ref={navRef as React.Ref<HTMLElement>}>
      <div className="wrap nav-inner">
        <span className="brand">
          accqui<span className="accent">.</span>
        </span>
        <button
          className="nav-toggle"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          aria-controls="marketing-nav-links"
          type="button"
          onClick={() => setOpen((v) => !v)}
        >
          <span></span>
        </button>
        <nav className="nav-links" id="marketing-nav-links" onClick={() => setOpen(false)}>
          <a href="#philosophy">Manifesto</a>
          <a href="#product">Tools</a>
          <a href="#how">How</a>
          <a href="/join/apply" className="nav-cta">
            Apply to join
          </a>
        </nav>
      </div>
    </header>
  );
}
