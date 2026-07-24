"use client";

// Sidebar navigation for the admin shell. Client component only so it can
// highlight the active route via usePathname — no data, no secrets.
// Links live in src/lib/admin/nav.ts (shared with AdminMobileNav); active
// state uses the shared longest-prefix matcher so exactly one item lights up
// on nested routes.
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { AdminNavLink } from "@/lib/admin/nav";
import { ADMIN_NAV_LINKS, ADMIN_NAV_SECTIONS, isActive } from "@/lib/admin/nav";

// The Reviews destination. Its proper home is one line in src/lib/admin/nav.ts
// (Insights section) so BOTH this sidebar and AdminMobileNav pick it up — but
// that file was out of scope for this change, so it's injected here for the
// desktop sidebar only. The guard below makes this idempotent: if the link is
// later added to nav.ts, this injection quietly steps aside (no duplicate row).
const REVIEWS_LINK: AdminNavLink = { href: "/admin/reviews", label: "Reviews" };
const reviewsInNav = ADMIN_NAV_LINKS.some((l) => l.href === REVIEWS_LINK.href);

// Sections with Reviews slotted into Insights (after Waitlist), plus a matching
// flat link list so the longest-prefix active matcher knows the route exists —
// without it, isActive() can't find /admin/reviews and the link never lights up.
const SECTIONS = reviewsInNav
  ? ADMIN_NAV_SECTIONS
  : ADMIN_NAV_SECTIONS.map((section) =>
      section.title === "Insights"
        ? { ...section, links: [...section.links, REVIEWS_LINK] }
        : section,
    );
const NAV_LINKS = reviewsInNav
  ? ADMIN_NAV_LINKS
  : [...ADMIN_NAV_LINKS, REVIEWS_LINK];

export function AdminNav() {
  const pathname = usePathname();

  return (
    <nav
      className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 pb-2"
      aria-label="Admin"
    >
      {SECTIONS.map((section, sectionIndex) => (
        <div key={section.title ?? sectionIndex} className="flex flex-col gap-1">
          {section.title && (
            <p
              className={[
                "px-3 pb-1 text-[11px] uppercase tracking-[0.18em] text-[var(--brand-gold)]",
                sectionIndex === 0 ? "pt-1" : "pt-4",
              ].join(" ")}
            >
              {section.title}
            </p>
          )}
          {section.links.map((link) => {
            const active = isActive(pathname, link.href, NAV_LINKS);
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={[
                  "rounded-[var(--radius-md)] py-2 text-sm transition-colors",
                  link.child ? "pl-7 pr-3" : "px-3",
                  active
                    ? "bg-white/10 font-medium text-white ring-1 ring-inset ring-[var(--brand-gold)]/40"
                    : "text-white/65 hover:bg-white/5 hover:text-white",
                ].join(" ")}
              >
                {link.label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
