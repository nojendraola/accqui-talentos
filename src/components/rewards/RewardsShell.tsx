"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BadgePoundSterling,
  Compass,
  House,
  MapPinned,
  Menu,
  Repeat2,
  UserRound,
  WalletCards,
  ReceiptText,
  Gift,
  UsersRound,
  X,
} from "lucide-react";
import { useState } from "react";
import { Logo } from "@/components/ui/Logo";

const navigation = [
  { href: "/app", label: "Home", icon: House, exact: true },
  { href: "/app/discover", label: "Discover", icon: Compass },
  { href: "/app/rewards", label: "Rewards", icon: WalletCards },
  { href: "/app/local-offers", label: "My local offers", icon: ReceiptText },
  { href: "/app/loyalty", label: "Local loyalty", icon: Gift },
  { href: "/app/referrals", label: "Invite a friend", icon: UsersRound },
  { href: "/app/journeys", label: "Journeys", icon: Repeat2 },
  { href: "/app/rent", label: "Rent", icon: BadgePoundSterling },
];

function active(pathname: string, href: string, exact?: boolean) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

export function RewardsShell({
  children,
  displayName,
  availablePoints,
  pointsLabel = "Available",
  showJourneys = false,
  showLocalOffers = false,
  showReferrals = false,
  showLoyalty = false,
  showPreferences = false,
}: {
  children: React.ReactNode;
  displayName: string;
  /** Null when the authoritative balance could not be read: shown as "—",
   *  never replaced by a sample figure. */
  availablePoints: number | null;
  /** "Sample" in the design preview, so an invented balance is labelled. */
  pointsLabel?: string;
  showJourneys?: boolean;
  showLocalOffers?: boolean;
  showReferrals?: boolean;
  showLoyalty?: boolean;
  showPreferences?: boolean;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const visibleNavigation = navigation.filter((item) => (showJourneys || item.href !== "/app/journeys") && (showLocalOffers || item.href !== "/app/local-offers") && (showReferrals || item.href !== "/app/referrals") && (showLoyalty || item.href !== "/app/loyalty"));

  return (
    <div className="rewards-app" data-rewards-shell>
      <a className="rewards-skip" href="#rewards-main">Skip to content</a>
      <aside id="rewards-navigation-panel" className={open ? "rewards-sidebar is-open" : "rewards-sidebar"}>
        <div className="rewards-sidebar__head">
          <Link className="rewards-brand" href="/app" aria-label="Accqui Rewards home">
            <Logo variant="wordmark" tone="paper" size="md" asLink={false} ariaLabel="Accqui" />
          </Link>
          <button className="rewards-sidebar__close" onClick={() => setOpen(false)} aria-label="Close navigation">
            <X size={20} />
          </button>
        </div>
        <p className="rewards-sidebar__eyebrow">Your renting advantage</p>
        <nav className="rewards-nav" aria-label="Rewards navigation">
          {visibleNavigation.map((item) => {
            const Icon = item.icon;
            const isActive = active(pathname, item.href, item.exact);
            return (
              <Link key={item.href} href={item.href} className={isActive ? "is-active" : ""} aria-current={isActive ? "page" : undefined} onClick={() => setOpen(false)}>
                <Icon size={19} strokeWidth={1.8} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="rewards-sidebar__nearby">
          <MapPinned size={22} />
          <strong>Discover Accqui partners</strong>
          <span>Browse available places and offers</span>
          <Link href="/app/discover">Explore partners</Link>
        </div>
        <div className="rewards-sidebar__account">
          <div className="rewards-avatar">{displayName.slice(0, 1).toUpperCase()}</div>
          <div><strong>{displayName}</strong><span>Free member</span></div>
          <Link href="/app/account" aria-label="Open account"><UserRound size={18} /></Link>
        </div>
      </aside>
      {open ? <button className="rewards-overlay" aria-label="Close navigation" onClick={() => setOpen(false)} /> : null}
      <div className="rewards-stage">
        <header className="rewards-topbar">
          <button className="rewards-menu" onClick={() => setOpen(true)} aria-label="Open navigation" aria-expanded={open} aria-controls="rewards-navigation-panel"><Menu size={22} /></button>
          <Logo variant="wordmark" size="sm" href="/app" ariaLabel="Accqui Rewards home" className="rewards-mobile-brand" />
          <Link className="rewards-points-pill" href="/app/activity"><span>{pointsLabel}</span><strong>{availablePoints === null ? "—" : availablePoints.toLocaleString("en-GB")} pts</strong></Link>
        </header>
        <main id="rewards-main" className="rewards-main">{children}</main>
        <nav aria-label="Rewards policies" style={{ padding: "12px 24px", display: "flex", flexWrap: "wrap", gap: 20, marginBottom: 72 }}><Link href="/legal">Rewards policy preview</Link><Link href="/cookies">Cookie settings</Link>{showPreferences ? <Link href="/app/preferences">Email preferences</Link> : null}<a href="mailto:support@accqui.com">Support</a></nav>
        <nav className="rewards-bottom-nav" aria-label="Mobile rewards navigation">
          {/* Four stable primary destinations. Optional features remain reachable
              from the same menu on mobile, without displacing rent verification. */}
          {visibleNavigation.filter((item) => ["/app", "/app/discover", "/app/rewards", "/app/rent"].includes(item.href)).map((item) => {
            const Icon = item.icon;
            const isActive = active(pathname, item.href, item.exact);
            return <Link key={item.href} href={item.href} className={isActive ? "is-active" : ""}><Icon size={20} /><span>{item.label}</span></Link>;
          })}
        </nav>
      </div>
    </div>
  );
}
