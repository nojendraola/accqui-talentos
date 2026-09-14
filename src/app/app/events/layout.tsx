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
import { isPreviewEnabled } from "@/lib/events/preview-fixtures";
import "@/app/designs/events.css";

export const metadata: Metadata = {
  title: { default: "Events", template: "%s · Accqui Events" },
  // A preview built on sample data has no business in a search index.
  robots: { index: false, follow: false },
};

export default function EventsJourneyLayout({ children }: { children: React.ReactNode }) {
  // Fail closed. In production, or in any environment that did not explicitly
  // set EVENTS_PREVIEW_ENABLED="true", this whole subtree does not exist.
  if (!isPreviewEnabled()) notFound();

  return (
    <div className="ev-journey">
      <PartnersJourneyNav active="events" />

      <div className="ev-demo-banner" role="note">
        <FlaskConical size={17} aria-hidden />
        <div>
          <strong>Development preview — sample data only</strong>
          These events, prices, orders and tickets are invented for design review.
          No payment is taken, no Accqui Points are spent or debited, no email is
          sent, and the QR codes shown are <b>not valid for entry</b>. Nothing here
          is connected to a real booking, payment or rewards system.
        </div>
      </div>

      {children}
    </div>
  );
}
