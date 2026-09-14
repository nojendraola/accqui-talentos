// The Events entry point on the customer's Partners area.
//
// This is the link the approved journey starts from: a customer is browsing
// local partners, and here is where they find out those partners have tickets
// on sale. Without it, /app/events is reachable only by typing the URL, which
// is not a journey.
//
// It is rendered ONLY when the Events preview is switched on, so it does not
// advertise a section that does not exist yet in an environment where Events
// is off. See src/lib/events/preview-fixtures.ts for the guard.

import Link from "next/link";
import { ArrowRight, CalendarDays } from "lucide-react";

export function EventsEntryCard({ count }: { count: number }) {
  return (
    <section className="ev-entry">
      <div className="ev-entry__icon" aria-hidden>
        <CalendarDays size={22} />
      </div>
      <div className="ev-entry__body">
        <span>New</span>
        <h2>Events from local partners</h2>
        <p>
          Tickets Accqui has bought and resells directly — pay by card and use your
          Accqui Points to bring the price down. No booking fee.
        </p>
      </div>
      <Link className="ev-entry__cta" href="/app/events">
        {count === 1 ? "1 event on sale" : `${count} events on sale`}
        <ArrowRight size={16} aria-hidden />
      </Link>
    </section>
  );
}
