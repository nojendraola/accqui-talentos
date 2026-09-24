// The Events journey shell.
//
// ── WHY "MY TICKETS" LIVES HERE AND NOWHERE ELSE ────────────────────────────
// The approved design requires the My tickets shortcut to be visible inside the
// Partners/Events/booking/tickets journey and NOT on the homepage, in global
// navigation, or on unrelated pages.
//
// This layout file wraps exactly `/app/events/**` and nothing else. React does
// not render a layout for a route outside its own subtree, so visibility is a
// consequence of WHERE THE USER IS, structurally — not of a flag, a cookie,
// localStorage or a "has visited Partners" boolean. Navigating away unmounts
// this layout and the shortcut is gone, with no state to clear and nothing that
// can be left switched on by accident.
//
// The shortcut is deliberately NOT added to RewardsShell
// (src/components/rewards/RewardsShell.tsx), which is the global renter
// navigation: putting it there would show it on Discover, Rewards, Journeys and
// Rent, which is precisely what the design forbids.
//
// NOTE ON ACCESS: this navigation rule is presentation only. It is not, and must
// never be mistaken for, an access control. A direct authenticated link to an
// order or a ticket must still pass a server-side ownership check on the real
// backend; hiding a link protects nothing.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FlaskConical } from "lucide-react";
import { PartnersJourneyNav } from "@/components/events/PartnersJourneyNav";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";
import { catalogueSource } from "@/lib/events/catalogue";
import { memberPointsBalance } from "@/lib/events/reservations";
import { isLiveTicketing } from "@/lib/events/live-ticketing";
import { EventsAtmosphere } from "@/components/events/EventsAtmosphere";
import "@/app/designs/events.css";

export const metadata: Metadata = {
  title: { default: "Events", template: "%s · Accqui Events" },
  // A preview built on sample data has no business in a search index.
  robots: { index: false, follow: false },
};

export default async function EventsJourneyLayout({ children }: { children: React.ReactNode }) {
  // Fail closed. In production, or in any environment that did not explicitly
  // set EVENTS_PREVIEW_ENABLED="true", this whole subtree does not exist.
  if (!isEventsSurfaceEnabled()) notFound();

  // Which points implementation the booking service actually resolved. The
  // service LABELS its answer, so the banner states what is connected.
  //
  // An unreadable balance used to fall through to "development adapter". That
  // was a lie with the worst possible shape: a failure to ask became a claim
  // about the answer, so an expired session or an identity outage made the page
  // announce the wrong provider — most misleading exactly when a reader is
  // trying to work out what went wrong. Unknown is now its own state.
  const balance = catalogueSource() === "service" ? await memberPointsBalance() : undefined;
  const pointsSource = balance?.mode === "live" ? balance.source : undefined;
  const pointsProvider: "rewards" | "adapter" | "unknown" =
    pointsSource === "rewards-service" ? "rewards" : pointsSource ? "adapter" : "unknown";

  return (
    <div className="dsgn-play ev-journey">
      <EventsAtmosphere />
      <PartnersJourneyNav active="events" />

      {/* The banner has to match what is actually on the page. Once the booking
          service is supplying the catalogue, "these events are invented" is no
          longer true, and a banner that says so next to a real reservation
          teaches a reviewer to ignore banners. On the live site (see
          isLiveTicketing) there is no development banner at all: sample data
          cannot be served in production, and its tickets are real. */}
      {isLiveTicketing() ? null : (
        <div className="ev-demo-banner" role="note">
          <FlaskConical size={17} aria-hidden />
          {catalogueSource() === "service" ? (
            <div>
              <strong>Development preview — real database, no payments</strong>
              These events, prices and reservations come from the Events booking
              service and its PostgreSQL database: a reservation here really holds
              Accqui allocation and really freezes its per-ticket prices. What is
              still <b>not</b> real: no real money is taken, and any ticket shown is a
              <b> test ticket</b> signed with a development key — <b>not valid for entry</b>.{" "}
              {pointsProvider === "rewards" ? (
                <>
                  Accqui Points are held and redeemed by the <b>local Rewards service</b> in
                  its own development database, for a development identity — not a hosted
                  ledger or a real account.
                </>
              ) : pointsProvider === "adapter" ? (
                <>
                  Accqui Points are held by a <b>development adapter</b> — never spent or
                  debited in the Accqui Rewards ledger.
                </>
              ) : (
                <>
                  Which points implementation is connected is <b>unknown right now</b> — the
                  balance could not be read. No claim is made about it either way.
                </>
              )}
            </div>
          ) : (
            <div>
              <strong>Development preview — sample data only</strong>
              These events, prices, orders and tickets are invented for design review.
              No payment is taken, no Accqui Points are spent or debited, no email is
              sent, and the QR codes shown are <b>not valid for entry</b>. Nothing here
              is connected to a real booking, payment or rewards system.
            </div>
          )}
        </div>
      )}

      {children}
    </div>
  );
}
