// Single source of truth for the admin navigation.
//
// Consumed by both AdminNav (desktop sidebar) and AdminMobileNav (hamburger
// sheet) so the two surfaces can never drift apart again. Plain data + pure
// helpers — safe to import from server or client components.

export interface AdminNavLink {
  href: string;
  label: string;
  /** Match only when pathname === href (used by /admin so it doesn't match the whole tree). */
  exact?: boolean;
  /** Render indented beneath the previous link (e.g. Interview intel under Interviews). */
  child?: boolean;
}

export interface AdminNavSection {
  title: string | null;
  links: AdminNavLink[];
}

// Grouped for the sidebar: daily-driver pipeline work first, then insights,
// community surfaces, and rarely-touched system config last.
export const ADMIN_NAV_SECTIONS: AdminNavSection[] = [
  {
    title: "Pipeline",
    links: [
      { href: "/admin", label: "Dashboard", exact: true },
      { href: "/admin/applications", label: "Applications" },
      { href: "/admin/applications/in-progress", label: "In progress", child: true },
      { href: "/admin/restart-london", label: "Restart London" },
      { href: "/admin/interviews", label: "Interviews" },
      { href: "/admin/interviews/intelligence", label: "Interview intel", child: true },
    ],
  },
  {
    title: "Insights",
    links: [
      { href: "/admin/intelligence", label: "Intelligence" },
      { href: "/admin/stories", label: "Stories" },
      { href: "/admin/heard", label: "What we heard" },
      { href: "/admin/waitlist", label: "Waitlist" },
    ],
  },
  {
    title: "Community",
    links: [
      { href: "/admin/contributors", label: "Contributors" },
      { href: "/admin/ambassadors", label: "Ambassadors" },
      { href: "/admin/community", label: "Community" },
    ],
  },
  {
    title: "London beta",
    links: [{ href: "/admin/beta-cohort", label: "Beta cohort" }],
  },
  {
    title: "System",
    links: [
      { href: "/admin/bugs", label: "Bug reports" },
      { href: "/admin/deletion-requests", label: "Deletion requests" },
      { href: "/admin/email-templates", label: "Email templates" },
      { href: "/admin/emails", label: "Email health" },
      { href: "/admin/team", label: "Team" },
      { href: "/admin/settings", label: "Settings" },
    ],
  },
];

/** Flat list of every admin destination, in section order. */
export const ADMIN_NAV_LINKS: AdminNavLink[] = ADMIN_NAV_SECTIONS.flatMap(
  (section) => section.links,
);

function matchesPrefix(pathname: string, link: AdminNavLink): boolean {
  if (link.exact) return pathname === link.href;
  return pathname === link.href || pathname.startsWith(`${link.href}/`);
}

/**
 * Longest-prefix active matching: a link is active iff it matches the
 * pathname AND no other nav link with a longer href also matches. This keeps
 * exactly one item highlighted on nested routes — e.g. on
 * /admin/interviews/intelligence both "Interviews" and "Interview intel"
 * prefix-match, but only the longer "Interview intel" wins.
 */
export function isActive(
  pathname: string,
  href: string,
  links: AdminNavLink[] = ADMIN_NAV_LINKS,
): boolean {
  const link = links.find((l) => l.href === href);
  if (!link || !matchesPrefix(pathname, link)) return false;
  return !links.some(
    (other) =>
      other.href !== link.href &&
      other.href.length > link.href.length &&
      matchesPrefix(pathname, other),
  );
}
