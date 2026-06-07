"use client";

// Mobile admin navigation — hamburger sheet exposing ALL 11 admin destinations.
// Replaces the previous flat 3-link row (Home / Apps / Interviews) which left
// 8 destinations hidden on mobile.
//
// Uses native <details>/<summary> for the disclosure — zero JS framework
// dependencies, keyboard-accessible by default, plays nicely with screen
// readers. usePathname highlights the active route. Closes the sheet on
// link click so the user lands on their target without re-tapping.

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

const LINKS = [
  { href: "/admin", label: "Dashboard", exact: true },
  { href: "/admin/intelligence", label: "Intelligence" },
  { href: "/admin/applications", label: "Applications" },
  { href: "/admin/interviews", label: "Interviews" },
  { href: "/admin/interviews/intelligence", label: "Interview intel" },
  { href: "/admin/contributors", label: "Contributors" },
  { href: "/admin/ambassadors", label: "Ambassadors" },
  { href: "/admin/community", label: "Community" },
  { href: "/admin/bugs", label: "Bug reports" },
  { href: "/admin/research", label: "Research" },
  { href: "/admin/settings", label: "Settings" },
];

export function AdminMobileNav() {
  const pathname = usePathname();
  const router = useRouter();
  const detailsRef = useRef<HTMLDetailsElement>(null);

  // Close the sheet whenever the route changes (i.e. the user tapped a link).
  // Effects on pathname change handle the case where Link navigations don't
  // get a click handler.
  useEffect(() => {
    if (detailsRef.current?.open) {
      detailsRef.current.open = false;
    }
    // Disable the lint warning — usePathname triggers re-renders on route change,
    // and closing the sheet is exactly the intent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Esc key closes the sheet (matches modal convention).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && detailsRef.current?.open) {
        detailsRef.current.open = false;
        // Restore focus to the summary so keyboard users aren't lost.
        const summary = detailsRef.current.querySelector("summary");
        (summary as HTMLElement | null)?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <details ref={detailsRef} className="group relative">
      <summary
        className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-[var(--radius-md)] text-white/85 transition-colors hover:bg-white/10 focus:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-gold)] list-none [&::-webkit-details-marker]:hidden"
        aria-label="Open admin menu"
      >
        {/* Hamburger / X icon — uses sibling-state hack via group-open */}
        <svg
          width="20"
          height="20"
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
          className="transition-transform"
        >
          <path
            d="M3 5h14M3 10h14M3 15h14"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            className="group-open:opacity-0"
          />
          <path
            d="M5 5l10 10M15 5l-10 10"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            className="opacity-0 group-open:opacity-100"
          />
        </svg>
      </summary>

      {/* Sheet — slides down beneath the topbar, full-width on small phones */}
      <nav
        className="absolute right-0 top-12 z-40 w-screen max-w-[280px] overflow-hidden rounded-[var(--radius-card)] bg-[var(--brand-navy)] py-2 shadow-[0_12px_36px_rgba(0,0,0,0.5)] ring-1 ring-white/10"
        aria-label="Admin"
      >
        <ul className="flex flex-col">
          {LINKS.map((link) => {
            const active = link.exact
              ? pathname === link.href
              : pathname === link.href || pathname.startsWith(`${link.href}/`);
            return (
              <li key={link.href}>
                <Link
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    // Close immediately (Next routes are fast but the effect
                    // hook runs only after navigation completes).
                    if (detailsRef.current?.open) detailsRef.current.open = false;
                  }}
                  className={[
                    "block px-5 py-2.5 text-[15px] transition-colors min-h-11",
                    active
                      ? "bg-white/10 font-semibold text-white"
                      : "text-white/75 hover:bg-white/5 hover:text-white",
                  ].join(" ")}
                >
                  {link.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </details>
  );
}
