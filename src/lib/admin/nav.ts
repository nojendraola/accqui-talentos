// Single source of truth for the admin navigation.
//
// Consumed by both AdminNav (desktop sidebar) and AdminMobileNav (hamburger
// sheet) so the two surfaces can never drift apart again. Plain data + pure
// helpers — safe to import from server or client components.

import { rewardsWorkspaceNavigation } from "@/lib/rewards/admin-workspace-nav";

export const REWARDS_OFFERS_DESK_URL = "https://rewards.accqui.com/offers-desk";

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

// Grouped around the three active products: renter reviews, talent operations,
// and research publishing. Dormant product modules stay in code but do not
// appear in the operational navigation.
export const ADMIN_NAV_SECTIONS: AdminNavSection[] = [
  {
    title: "Operations",
    links: [
      { href: "/admin", label: "Dashboard", exact: true },
      { href: "/admin/rewards", label: "Rewards" },
      { href: REWARDS_OFFERS_DESK_URL, label: "Offers desk", child: true },
      { href: "/admin/reviews", label: "Renter reviews" },
      { href: "/admin/applications", label: "Applications" },
      { href: "/admin/applications/in-progress", label: "In progress", child: true },
      { href: "/admin/interviews", label: "Interviews" },
      { href: "/admin/interviews/intelligence", label: "Interview intel", child: true },
    ],
  },
  {
    title: "Research",
    links: [
      { href: "/admin/stories", label: "Stories" },
      { href: "/admin/heard", label: "What we heard" },
      { href: "/admin/waitlist", label: "Waitlist" },
    ],
  },
  {
    title: "System",
    links: [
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

export type AdminSurface = "main" | "careers" | "rewards";

/** A product deployment never renders navigation into the other product. */
export function adminNavSections(surface: AdminSurface, merchantLoyalty = false): AdminNavSection[] {
  if (surface === "rewards") {
    return ["workspace", "operations"].map((group) => ({
      title: group === "workspace" ? "Rent Rewards" : "Operations",
      links: rewardsWorkspaceNavigation(merchantLoyalty).filter((item) => item.group === group).map((item) => ({
        href: item.href, label: item.label, exact: item.href === "/admin/rewards",
      })),
    }));
  }
  if (surface === "careers") {
    return ADMIN_NAV_SECTIONS.map((section) => ({
      ...section,
      links: section.links.filter((link) => link.href !== "/admin/rewards" && link.href !== REWARDS_OFFERS_DESK_URL),
    })).filter((section) => section.links.length > 0);
  }
  return ADMIN_NAV_SECTIONS;
}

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
