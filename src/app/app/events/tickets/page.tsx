// My tickets — one credential per ticket, grouped under its order.
//
// ── TWO MODES, AND THE PAGE SAYS WHICH ──────────────────────────────────────
// With the Events booking service configured, this lists ISSUED development
// test tickets read server-to-server from the service, which filters them on the
// member in SQL. Each carries a real, standard QR code of a signed credential —
// signed with a DEVELOPMENT key, labelled, and not valid for entry.
//
// Without the service, it shows the approved SAMPLE: invented orders and
// QR-SHAPED PLACEHOLDERS (src/components/events/DemoQr.tsx), undecodable.
//
// ── THE ACCESS POINT, STATED PLAINLY ────────────────────────────────────────
// This page is reachable only from inside the Events journey, because that is
// where the design puts the shortcut. That is NAVIGATION, not security. Every
// ticket read is authorised by the booking service against the member, so a
// direct link to somebody else's order returns "not found" whether or not a
// link to it was ever displayed.

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarDays, MapPin, Ticket as TicketIcon } from "lucide-react";
import { DemoQr } from "@/components/events/DemoQr";
import { TicketQr } from "@/components/events/TicketQr";
import { RefundContact } from "@/components/events/RefundContact";
import { myIssuedTickets, type IssuedOrder } from "@/lib/events/tickets";
import { isLiveTicketing } from "@/lib/events/live-ticketing";
import {
  CustomerIdentityUnavailable,
  CustomerSessionRequired,
} from "@/lib/events/reservations";
import {
  formatEventTime,
  formatPence,
  formatPoints,
  previewEvent,
} from "@/lib/events/preview-fixtures";

export const metadata: Metadata = { title: "My tickets" };

/**
 * We could not establish whether they are signed in. Says so, and offers the
 * only useful action. Deliberately shows NO tickets and no sample: an
 * unreadable session must never become somebody else's tickets, or invented
 * ones presented beside real ticket references.
 */
function IdentityUnavailable() {
  return (
    <>
      <div className="ev-head">
        <span>Partners · Events</span>
        <h1>My tickets</h1>
      </div>
      <div className="ev-state" role="status">
        <TicketIcon size={30} aria-hidden />
        <h2>We could not check your sign-in just now</h2>
        <p>
          This is a problem at our end, not with your account or your tickets. Your
          tickets are safe and nothing has changed. Try again in a moment.
        </p>
        <Link className="ev-cta" href="/app/events/tickets">
          Try again
        </Link>
      </div>
    </>
  );
}

/** Two sample orders, so the grouping ("one order, several tickets") is visible
 *  rather than described. Amounts are the frozen per-ticket figures the pricing
 *  rule would have produced. */
const SAMPLE_ORDERS = [
  {
    reference: "ACQ-DEMO-0001",
    eventId: "sample-northern-quarter-live",
    purchasedOn: "2026-09-12",
    tickets: [
      { reference: "NQL-4821-A", cashPence: 1000, appliedPoints: 400 },
      { reference: "NQL-4821-B", cashPence: 1000, appliedPoints: 400 },
    ],
  },
  {
    reference: "ACQ-DEMO-0002",
    eventId: "sample-late-night-film-club",
    purchasedOn: "2026-09-13",
    tickets: [{ reference: "LNF-9037-A", cashPence: 900, appliedPoints: 0 }],
  },
] as const;

/** Where sign-in sends them back to. A literal, because it is OUR path and the
 *  browser never supplies it; `safeNext` on the sign-in side is what gates
 *  anything a caller could have chosen. */
const RETURN_PATH = "/app/events/tickets";

export default async function MyTicketsPage() {
  // ── THE LINK A TICKET EMAIL CARRIES ───────────────────────────────────────
  // Opened on a new device, or after a session lapses, this page used to render
  // the journey's generic error card: "Something went wrong on our side. Your
  // Accqui Points have not been spent" — blaming us for a sign-in, reassuring
  // about a purchase nobody was making, and offering a retry that could never
  // work. Being signed out is not an error; it is a state with an obvious next
  // step, and this is the one page a customer reaches from their email.
  //
  // An OUTAGE is deliberately not the same answer. If the identity authority
  // cannot be reached we do not know whether they are signed in, and sending
  // them to sign in would ask them to do the one thing that also cannot work,
  // returning them here to be bounced again.
  let issued: readonly IssuedOrder[] | undefined;
  try {
    issued = await myIssuedTickets();
  } catch (error) {
    if (error instanceof CustomerSessionRequired) {
      // Caught deliberately narrowly, and redirect() is called OUTSIDE this
      // block: it works by throwing, so redirecting in here would be caught by
      // the very handler that asked for it.
      // `reauth=1` because a cookie may well still exist: the booking service
      // is what refused this session, and without the marker the sign-in page
      // would send them straight back here on the strength of that cookie.
      redirect(`/auth/signin?reauth=1&next=${encodeURIComponent(RETURN_PATH)}`);
    }
    if (error instanceof CustomerIdentityUnavailable) return <IdentityUnavailable />;
    // Anything else stays unexplained on purpose and reaches the journey's
    // error boundary, which shows a digest and no detail.
    throw error;
  }
  if (issued !== undefined) return <IssuedTickets orders={issued} />;

  const orders = SAMPLE_ORDERS.map((order) => ({
    ...order,
    event: previewEvent(order.eventId),
  })).filter((order) => order.event !== undefined);

  if (orders.length === 0) {
    return (
      <>
        <div className="ev-head">
          <span>Partners · Events</span>
          <h1>My tickets</h1>
        </div>
        <div className="ev-state">
          <TicketIcon size={30} aria-hidden />
          <h2>No tickets yet</h2>
          <p>
            When you book an event, every ticket appears here straight away — you do not
            need the confirmation email to get in.
          </p>
          <Link className="ev-cta ev-cta--ghost" href="/app/events">
            Browse events
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="ev-head">
        <span>Partners · Events</span>
        <h1>My tickets</h1>
        <p>
          Every person needs their own ticket. Show the code at the door — staff scan it
          with the Accqui scanner.
        </p>
      </div>

      {orders.map((order) => {
        const event = order.event!;
        return (
          <section key={order.reference} style={{ marginBottom: 26 }}>
            <div className="ev-panel" style={{ marginBottom: 14 }}>
              <h2 style={{ marginBottom: 8 }}>{event.title}</h2>
              <div className="ev-meta" style={{ marginTop: 0 }}>
                <div>
                  <CalendarDays size={15} aria-hidden />
                  {formatEventTime(event.startsAt)}
                </div>
                <div>
                  <MapPin size={15} aria-hidden />
                  {event.venueName}, {event.venueAddress}, {event.city}
                </div>
                <div>
                  <TicketIcon size={15} aria-hidden />
                  Sample order {order.reference} · {order.tickets.length}{" "}
                  {order.tickets.length === 1 ? "ticket" : "tickets"}
                </div>
              </div>
            </div>

            <div className="ev-tickets">
              {order.tickets.map((ticket, index) => (
                <article className="ev-ticket" key={ticket.reference}>
                  <div className="ev-ticket__head">
                    <h3>
                      Ticket {index + 1} of {order.tickets.length}
                    </h3>
                    <p>
                      {formatPence(ticket.cashPence)}
                      {ticket.appliedPoints > 0
                        ? ` + ${formatPoints(ticket.appliedPoints)} points`
                        : ""}
                    </p>
                  </div>
                  <div className="ev-ticket__qr">
                    <DemoQr seed={ticket.reference} />
                  </div>
                  <div className="ev-ticket__ref">{ticket.reference}</div>
                </article>
              ))}
            </div>
          </section>
        );
      })}

      <p className="ev-note">
        Entry conditions are set by the venue and shown on each event page. Tickets
        cannot be transferred in this version.
      </p>
      <RefundContact />
    </>
  );
}

function IssuedTickets({ orders }: { orders: readonly IssuedOrder[] }) {
  if (orders.length === 0) {
    return (
      <>
        <div className="ev-head">
          <span>Partners · Events</span>
          <h1>My tickets</h1>
        </div>
        <div className="ev-state">
          <TicketIcon size={30} aria-hidden />
          <h2>No tickets yet</h2>
          <p>
            Tickets appear here once your payment has been confirmed by the server and
            your tickets have been issued. Arriving at a confirmation page does not
            issue them.
          </p>
          <Link className="ev-cta ev-cta--ghost" href="/app/events">
            Browse events
          </Link>
        </div>
      </>
    );
  }

  // Test wording unless this is the live site AND every ticket's own trust
  // domain is PRODUCTION. Each code is labelled individually by TicketQr too.
  const testTickets = !isLiveTicketing()
    || orders.some((order) => order.tickets.some((ticket) => ticket.trustDomain !== "PRODUCTION"));

  return (
    <>
      <div className="ev-head">
        <span>Partners · Events</span>
        <h1>My tickets</h1>
        {testTickets ? (
          <p>
            Every person needs their own ticket. These are <b>test tickets</b> issued by the
            local booking service with a development signing key — they are real, scannable
            codes, and they are <b>not valid for entry</b>.
          </p>
        ) : (
          <p>Every person needs their own ticket.</p>
        )}
      </div>

      {orders.map((order) => (
        <section key={order.orderId} style={{ marginBottom: 26 }}>
          <div className="ev-panel" style={{ marginBottom: 14 }}>
            <h2 style={{ marginBottom: 8 }}>{order.event.title}</h2>
            <div className="ev-meta" style={{ marginTop: 0 }}>
              <div>
                <CalendarDays size={15} aria-hidden />
                {formatEventTime(order.event.startsAt)}
              </div>
              <div>
                <MapPin size={15} aria-hidden />
                {order.event.venueName}, {order.event.venueAddress}, {order.event.venueCity}
              </div>
              <div>
                <TicketIcon size={15} aria-hidden />
                Order {order.orderId.slice(0, 8).toUpperCase()} · {order.tickets.length}{" "}
                {order.tickets.length === 1 ? "ticket" : "tickets"}
              </div>
            </div>
          </div>

          <div className="ev-tickets">
            {order.tickets.map((ticket) => (
              <article className="ev-ticket" key={ticket.id}>
                <div className="ev-ticket__head">
                  <h3>
                    Ticket {ticket.ordinal} of {ticket.ofCount}
                  </h3>
                  <p>
                    {formatPence(ticket.payablePence)}
                    {ticket.pointsApplied > 0
                      ? ` + ${formatPoints(ticket.pointsApplied)} points`
                      : ""}
                  </p>
                </div>
                {ticket.entryRevokedAt ? (
                  // No code for a ticket staff marked not valid for entry: a door
                  // phone still holding an older pack could otherwise admit it.
                  <div className="ev-banner ev-banner--closed" data-testid={`ticket-revoked-${ticket.reference}`}>
                    <div>
                      <b>Not valid for entry.</b> Accqui marked this ticket not valid for entry on{" "}
                      {new Date(ticket.entryRevokedAt).toLocaleDateString("en-GB", { timeZone: "Europe/London" })}.
                    </div>
                  </div>
                ) : (
                  <div className="ev-ticket__qr">
                    <TicketQr
                      credential={ticket.credential}
                      reference={ticket.reference}
                      trustDomain={ticket.trustDomain}
                    />
                  </div>
                )}
                <div className="ev-ticket__ref">{ticket.reference}</div>
              </article>
            ))}
          </div>
        </section>
      ))}

      <p className="ev-note">
        Entry conditions are set by the venue and shown on each event page. Tickets
        cannot be transferred in this version. The confirmation email, when captured,
        links here and does not contain the codes.
      </p>
      <RefundContact />
    </>
  );
}
