import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarDays, MapPin, ShieldCheck } from "lucide-react";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { guestTicketLimit, isGuestCheckoutEnabled } from "@/lib/events/guest-checkout";
import { formatEventTime, formatPence, isOnSale, purchasableQuantity } from "@/lib/events/preview-fixtures";
import { GuestCheckoutForm } from "./GuestCheckoutForm";

export const metadata: Metadata = { title: "Guest checkout" };

function quantity(raw: string | undefined, max: number) {
  const value = Number.parseInt(raw ?? "1", 10);
  return Number.isSafeInteger(value) ? Math.min(Math.max(value, 1), Math.max(max, 1)) : 1;
}

export default async function GuestBookPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ quantity?: string }>;
}) {
  if (!isGuestCheckoutEnabled()) notFound();
  const event = await findCatalogueEvent((await params).eventId);
  if (!event || !isOnSale(event)) notFound();
  const maxQuantity = Math.min(purchasableQuantity(event), guestTicketLimit());
  const qty = quantity((await searchParams).quantity, maxQuantity);
  return (
    <>
      <Link className="ev-back ev-public-back" href={`/events/${event.id}`}><ArrowLeft size={16} aria-hidden /> Back to event</Link>
      <div className="ev-head ev-guest-head"><span>Secure checkout · Step 1 of 2</span><h1>Book your tickets.</h1><p>Enter the details required to receive and manage this booking.</p></div>
      <div className="ev-detail ev-guest-checkout">
        <GuestCheckoutForm eventId={event.id} quantity={qty} maxQuantity={maxQuantity} unitPence={event.regularPence} pricingVersion={event.pricingVersion} />
        <aside className="ev-booking" aria-label="Booking summary">
          <h2>{event.title}</h2>
          <p className="ev-note"><CalendarDays size={14} aria-hidden /> {formatEventTime(event.startsAt)}</p>
          <p className="ev-note"><MapPin size={14} aria-hidden /> {event.venueName}, {event.city}</p>
          <div className="ev-summary"><div className="ev-summary__row"><span>Standard ticket</span><span>{formatPence(event.regularPence)} each</span></div><div className="ev-summary__row ev-summary__row--fee"><span>Booking fee</span><span>None</span></div><div className="ev-summary__total"><span>{purchasableQuantity(event)} left</span><strong>Up to {maxQuantity} per guest booking</strong></div></div>
          <p className="ev-note"><ShieldCheck size={14} aria-hidden /> Inventory is confirmed when you continue. Your price is frozen for the payment window.</p>
        </aside>
      </div>
    </>
  );
}
