"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BadgePoundSterling,
  CalendarDays,
  Compass,
  House,
  Menu,
  Repeat2,
  UserRound,
  WalletCards,
  X,
} from "lucide-react";
import { useState } from "react";
import { Logo } from "@/components/ui/Logo";

const navigation = [
  { href: "/app", label: "Home", icon: House, exact: true },
  { href: "/app/discover", label: "Discover", icon: Compass },
  { href: "/app/rewards", label: "Rewards", icon: WalletCards },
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
  showEvents = false,
}: {
  children: React.ReactNode;
  displayName: string;
  /** Null when the authoritative balance could not be read: shown as "—",
   *  never replaced by a sample figure. */
  availablePoints: number | null;
  /** "Sample" in the design preview, so an invented balance is labelled. */
  pointsLabel?: string;
  showJourneys?: boolean;
  showEvents?: boolean;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  return (
    <div className="dsgn-play rewards-app rewards-app--play" data-rewards-shell>
      <a className="rewards-skip" href="#rewards-main">Skip to content</a>
      <header className="rewards-topbar">
        <div className="rewards-topbar__inner">
          <Link className="rewards-brand" href="/app" aria-label="Accqui Rewards home">
            <Logo variant="wordmark" size="sm" asLink={false} ariaLabel="Accqui Rewards home" />
          </Link>
          <button className="rewards-menu" onClick={() => setOpen(true)} aria-label="Open navigation" aria-expanded={open}>
            <Menu size={22} />
          </button>
          <nav className={open ? "rewards-nav is-open" : "rewards-nav"} aria-label="Rewards navigation">
            <div className="rewards-nav__mobile-head">
              <span>Navigate Accqui</span>
              <button onClick={() => setOpen(false)} aria-label="Close navigation"><X size={20} /></button>
            </div>
          {[...navigation, ...(showEvents ? [{ href: "/app/events", label: "Events", icon: CalendarDays, exact: false }] : [])]
            .filter((item) => showJourneys || item.href !== "/app/journeys")
            .map((item) => {
            const Icon = item.icon;
            const isActive = active(pathname, item.href, item.exact);
            return (
              <Link key={item.href} href={item.href} className={isActive ? "is-active" : ""} onClick={() => setOpen(false)}>
                <Icon size={19} strokeWidth={1.8} />
                <span>{item.label}</span>
              </Link>
            );
          })}
            <Link className="rewards-nav__account" href="/app/account" onClick={() => setOpen(false)}>
              <UserRound size={18} /> Account
            </Link>
          </nav>
          <div className="rewards-topbar__actions">
            <Link className="rewards-points-pill" href="/app/activity"><span>{pointsLabel}</span><strong>{availablePoints === null ? "—" : availablePoints.toLocaleString("en-GB")} pts</strong></Link>
            <Link className="rewards-account" href="/app/account" aria-label={`Open ${displayName}'s account`}>
              <span className="rewards-avatar">{displayName.slice(0, 1).toUpperCase()}</span>
              <span>{displayName}</span>
            </Link>
          </div>
        </div>
      </header>
      {open ? <button className="rewards-overlay" aria-label="Close navigation" onClick={() => setOpen(false)} /> : null}
      <div className="rewards-stage">
        <main id="rewards-main" className="rewards-main">{children}</main>
      </div>
    </div>
  );
}
