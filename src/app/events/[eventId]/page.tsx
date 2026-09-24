import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, Clock, Info, MapPin, ShieldCheck, Ticket } from "lucide-react";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { isGuestCheckoutEnabled } from "@/lib/events/guest-checkout";
import {
  artworkStyle,
  formatEventWhen,
  formatPence,
  isOnSale,
  remaining,
} from "@/lib/events/preview-fixtures";

type Props = { params: Promise<{ eventId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const event = await findCatalogueEvent((await params).eventId);
  return {
    title: event?.title ?? "Event",
    description: event?.strapline,
  };
}

export const dynamic = "force-dynamic";

export default async function PublicEventPage({ params }: Props) {
  const event = await findCatalogueEvent((await params).eventId);
  if (!event) notFound();

  const when = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
  const left = remaining(event);
  const onSale = isOnSale(event);
  const guestCheckout = isGuestCheckoutEnabled();
  const bookingHref = guestCheckout
    ? `/events/${encodeURIComponent(event.id)}/book`
    : `/app/events/${encodeURIComponent(event.id)}`;

  return (
    <>
      <Link className="ev-back ev-public-back" href="/events"><ArrowLeft size={16} aria-hidden /> All events</Link>

      <article className="ev-public-detail">
        <div className="ev-public-detail__art" style={artworkStyle(event)} aria-label={`${event.title} artwork`} role="img">
          <span className={`ev-pill ev-pill--${onSale ? "ok" : left === 0 ? "sold" : "closed"}`}>
            {onSale ? "On sale" : left === 0 ? "Sold out" : "Sales closed"}
          </span>
        </div>

        <div className="ev-public-detail__intro">
          <span className="ev-public-kicker">{event.city} · Accqui Events</span>
          <h1>{event.title}</h1>
          <p>{event.strapline}</p>
        </div>

        <div className="ev-public-detail__columns">
          <div className="ev-public-detail__main">
            <section className="ev-panel ev-public-keyfacts">
              <div><CalendarDays size={19} aria-hidden /><span><small>Date</small><strong>{when.date}</strong></span></div>
              <div><Clock size={19} aria-hidden /><span><small>Time</small><strong>{when.time}</strong></span></div>
              <div><MapPin size={19} aria-hidden /><span><small>Venue</small><strong>{event.venueName}</strong><span>{event.venueAddress}, {event.city}</span></span></div>
            </section>

            <section className="ev-panel"><h2>About this event</h2><p>{event.description}</p></section>

            <section className="ev-panel">
              <h2>Good to know</h2>
              <ul className="ev-conditions">
                {event.entryConditions.map((condition) => <li key={condition}><CheckCircle2 size={16} aria-hidden />{condition}</li>)}
              </ul>
            </section>
          </div>

          <aside className="ev-booking ev-public-booking" aria-label="Ticket booking options">
            <span className="ev-booking__label">Standard ticket</span>
            <div className="ev-booking__price"><strong>{formatPence(event.regularPence)}</strong><span> per person</span></div>
            <p className="ev-public-fee"><CheckCircle2 size={16} aria-hidden /> No booking fee</p>
            <div className="ev-public-stock"><Ticket size={17} aria-hidden /><span><strong>{left}</strong> of {event.allocation} Accqui tickets remaining</span></div>
            {onSale ? (
              <Link className="ev-cta ev-public-book" href={bookingHref}>Book tickets <ArrowRight size={17} aria-hidden /></Link>
            ) : (
              <span className="ev-cta ev-public-book is-disabled" aria-disabled="true">{left === 0 ? "Sold out" : "Sales closed"}</span>
            )}
            <p className="ev-note"><ShieldCheck size={14} aria-hidden /> Secure checkout. {guestCheckout ? "No account required." : "Sign in or create a free account to continue."}</p>
            <p className="ev-note"><Info size={14} aria-hidden /> Refund questions: <a href="mailto:support@accqui.com">support@accqui.com</a></p>
          </aside>
        </div>
      </article>
    </>
  );
}
