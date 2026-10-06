/** Product-scoped destinations. These links never grant operational authority. */
export const REWARDS_WORKSPACE_NAV = [
  { href: "/admin/rewards", label: "Daily workspace", group: "workspace" },
  { href: "/admin/rewards/partners", label: "Businesses", group: "workspace" },
  { href: "/admin/rewards/offers", label: "Offers & deals", group: "workspace" },
  { href: "/admin/rewards/rent", label: "Rent evidence", group: "workspace" },
  { href: "/admin/rewards/evidence-holds", label: "Evidence holds", group: "operations" },
  { href: "/admin/rewards/ledger", label: "Points ledger", group: "workspace" },
  { href: "/admin/rewards/redemptions", label: "Redemptions", group: "workspace" },
  { href: "/admin/rewards/club", label: "Club activity", group: "workspace" },
  { href: "/admin/rewards/loyalty", label: "Business loyalty", group: "operations" },
  { href: "/admin/rewards/rent-challenges", label: "Rent challenges", group: "operations" },
  { href: "/admin/rewards/privacy-cases", label: "Privacy requests", group: "operations" },
  { href: "/admin/rewards/campaigns", label: "Promotional campaigns", group: "operations" },
  { href: "/admin/rewards/referral-rules", label: "Referral rules", group: "operations" },
  { href: "/admin/rewards/members", label: "Members", group: "workspace" },
  { href: "/admin/rewards/events", label: "Events & tickets", group: "workspace" },
  { href: "/admin/rewards/messages", label: "Messages & support", group: "operations" },
  { href: "/admin/rewards/audit", label: "Activity log", group: "operations" },
  { href: "/admin/rewards/economics", label: "Rules & settings", group: "operations" },
] as const;

export function rewardsWorkspaceNavigation(merchantLoyalty = false) {
  return REWARDS_WORKSPACE_NAV.filter(item => merchantLoyalty === true || item.href !== "/admin/rewards/loyalty");
}

export function workspaceDestination(pathname: string, navigation: readonly (typeof REWARDS_WORKSPACE_NAV)[number][] = REWARDS_WORKSPACE_NAV) {
  return [...navigation].reverse().find((item) =>
    pathname === item.href || (item.href !== "/admin/rewards" && pathname.startsWith(`${item.href}/`)),
  );
}
