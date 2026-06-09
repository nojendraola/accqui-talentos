// Shared top-bar for /portal and /portal/* signed-in pages.
//
// Before this component, /portal/page.tsx had a topbar with sign-out, but
// /portal/data and /portal/feedback had a topbar with only a "← Back to
// portal" link — no sign-out. Users on those pages had to navigate back to
// the main portal just to sign out.
//
// PortalTopBar centralises the chrome:
//   - Brand lockup on the left, always a home-link to /
//   - Optional context label ("Your application" / "Your data" / etc.)
//   - "← Back to portal" link on sub-pages (omitted on the main portal)
//   - Sign-out form on EVERY signed-in portal page
//   - Optional notification bell slot
//
// Pure Server Component — no hooks. The sign-out form posts to /auth/signout
// (existing route handler).

import Link from "next/link";
import type { ReactNode } from "react";

interface PortalTopBarProps {
  /** Small caption to the right of the wordmark, e.g. "Your application", "Your data". */
  contextLabel?: string;
  /** When true, show "← Back to portal" link. Omit on the main /portal page. */
  showBackToPortal?: boolean;
  /** Optional slot for the NotificationBell (only mounted on /portal — sub-pages don't need it). */
  rightSlot?: ReactNode;
  /** When set ('admin' or 'super_admin'), show a prominent "Admin →" link in the topbar so privileged
   * users can jump straight to /admin without navigating away through /. */
  userRole?: "admin" | "super_admin" | null;
  /** When true, show "⚙ Account" link to /portal/settings. */
  showAccountSettings?: boolean;
}

export function PortalTopBar({
  contextLabel,
  showBackToPortal = false,
  rightSlot,
  userRole = null,
  showAccountSettings = true,
}: PortalTopBarProps) {
  const isAdmin = userRole === "admin" || userRole === "super_admin";
  return (
    <div className="play-portal__topbar">
      <Link
        href="/"
        aria-label="Accqui — home"
        className="play-portal__brand"
        style={{ display: "inline-flex", alignItems: "center", gap: 10, textDecoration: "none" }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/icon.svg"
          alt=""
          aria-hidden
          width={28}
          height={28}
          style={{ display: "block", borderRadius: 6 }}
        />
        <span>
          accqui<span className="play-portal__brand-dot">.</span>
        </span>
        {contextLabel ? (
          <span className="play-portal__brand-sub">{contextLabel}</span>
        ) : null}
      </Link>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        {rightSlot}
        {isAdmin && (
          <Link
            href="/admin"
            className="play-portal__btn"
            style={{
              background: "var(--ink)",
              color: "var(--paper)",
              borderColor: "var(--ink)",
            }}
          >
            Admin →
          </Link>
        )}
        {showAccountSettings && (
          <Link href="/portal/settings" className="play-portal__btn" aria-label="Account settings">
            Account
          </Link>
        )}
        {showBackToPortal && (
          <Link href="/portal" className="play-portal__btn">
            ← Back to portal
          </Link>
        )}
        {/* Sign-out posts to /auth/signout which clears cookies + redirects to /. */}
        <form action="/auth/signout" method="post">
          <button type="submit" className="play-portal__btn">
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}
