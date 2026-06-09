"use client";

// Sidebar navigation for the admin shell. Client component only so it can
// highlight the active route via usePathname — no data, no secrets.
import Link from "next/link";
import { usePathname } from "next/navigation";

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
  { href: "/admin/email-templates", label: "Email templates" },
  { href: "/admin/team", label: "Team" },
  { href: "/admin/settings", label: "Settings" },
];

export function AdminNav() {
  const pathname = usePathname();

  return (
    <nav className="flex flex-col gap-1 px-3" aria-label="Admin">
      {LINKS.map((link) => {
        const active = link.exact
          ? pathname === link.href
          : pathname === link.href || pathname.startsWith(`${link.href}/`);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={[
              "rounded-[var(--radius-md)] px-3 py-2 text-sm transition-colors",
              active
                ? "bg-white/10 font-medium text-white ring-1 ring-inset ring-[var(--brand-gold)]/40"
                : "text-white/65 hover:bg-white/5 hover:text-white",
            ].join(" ")}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
