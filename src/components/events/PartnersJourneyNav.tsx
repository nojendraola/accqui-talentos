// The customer Partners → Events → booking → tickets journey navigation.
//
// ── WHERE THIS APPEARS, AND WHY ─────────────────────────────────────────────
// The approved design says the customer enters their Partners area, finds
// Events there, and can reach My tickets from inside that journey. So this bar
// renders on exactly three surfaces:
//
//   /app/discover          the customer's Partners area (local partner discovery)
//   /app/partner/<slug>    a single partner inside that area
//   /app/events/**         Events listing, booking, checkout, tickets
//
// and on nothing else. It is NOT in RewardsShell
// (src/components/rewards/RewardsShell.tsx), which is the global renter
// navigation shown on Home, Rewards, Journeys and Rent — putting it there would
// expose My tickets on unrelated pages, which the design forbids.
//
// ── WHY THIS IS NOT A FLAG ──────────────────────────────────────────────────
// Visibility is decided by the ROUTE BEING RENDERED, on the server, every
// request. There is no cookie, no localStorage, no "has visited Partners"
// boolean and nothing to clear. Navigating from /app/discover to /app/rewards
// simply does not render this component, so the shortcut is gone — it cannot be
// left switched on by a stale flag, and it cannot follow the customer around.
//
// ── NOT A SECURITY BOUNDARY ─────────────────────────────────────────────────
// Hiding a link protects nothing. On the real backend every order and ticket
// read is authorised server-side against the signed-in account, so a direct
// link to somebody else's order returns "not found" whether or not this bar was
// ever displayed. This is presentation only.

import Link from "next/link";
import { CalendarDays, Store, Ticket } from "lucide-react";
import { Logo } from "@/components/ui/Logo";

/** Which surface is rendering the bar. Passed explicitly by the page rather
 *  than sniffed from the pathname, so the caller cannot render it by accident
 *  and a reader can see at a glance which routes include it. */
export type JourneyStep = "partners" | "events" | "tickets";

export function PartnersJourneyNav({ active }: { active: JourneyStep }) {
  return (
    <header className="ev-header">
      <div className="ev-header__brand">
        {/* The official lockup asset through the shared Logo component. */}
        <Logo variant="wordmark" size="sm" href="/app" ariaLabel="Accqui home" />
      </div>
      <nav className="ev-header__nav" aria-label="Partners and Events navigation">
        <Link
          href="/app/discover"
          className={active === "partners" ? "is-active" : ""}
          aria-current={active === "partners" ? "page" : undefined}
        >
          <Store size={15} aria-hidden />
          Partners
        </Link>
        <Link
          href="/app/events"
          className={active === "events" ? "is-active" : ""}
          aria-current={active === "events" ? "page" : undefined}
        >
          <CalendarDays size={15} aria-hidden />
          Events
        </Link>
        <Link
          href="/app/events/tickets"
          className={active === "tickets" ? "is-active" : ""}
          aria-current={active === "tickets" ? "page" : undefined}
        >
          <Ticket size={15} aria-hidden />
          My tickets
        </Link>
      </nav>
    </header>
  );
}
