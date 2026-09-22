"use client";

// Sidebar navigation for the admin shell. Client component only so it can
// highlight the active route via usePathname — no data, no secrets.
// Links live in src/lib/admin/nav.ts (shared with AdminMobileNav); active
// state uses the shared longest-prefix matcher so exactly one item lights up
// on nested routes.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { adminNavSections, isActive, type AdminSurface } from "@/lib/admin/nav";

export function AdminNav({ surface = "main" }: { surface?: AdminSurface }) {
  const pathname = usePathname();
  const sections = adminNavSections(surface);
  const links = sections.flatMap((section) => section.links);

  return (
    <nav
      className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 pb-2"
      aria-label="Admin"
    >
      {sections.map((section, sectionIndex) => (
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
            const active = isActive(pathname, link.href, links);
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
