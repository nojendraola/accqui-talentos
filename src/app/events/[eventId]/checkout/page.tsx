import Link from "next/link";
import { notFound } from "next/navigation";
import { findCatalogueEvent } from "@/lib/events/catalogue";
import { formatPence, isOnSale, remaining } from "@/lib/events/preview-fixtures";
import { newIdempotencyKey } from "@/lib/events/reservations";
import { guestReserveAction } from "./actions";

export const dynamic = "force-dynamic";
export default async function GuestCheckout({ params, searchParams }: {
  params: Promise<{ eventId: string }>; searchParams: Promise<{ error?: string }>;
}) {
  const event = await findCatalogueEvent((await params).eventId);
  if (!event || !isOnSale(event)) notFound();
  const error = (await searchParams).error;
  return <main className="marketplace"><div className="market-event-detail" style={{ maxWidth: 760 }}>
    <Link className="market-back" href={`/events/${event.id}`}>← Back to event</Link>
    <span className="market-kicker">Secure guest checkout</span><h1>Buy tickets</h1>
    <p>{event.title} · {formatPence(event.regularPence)} each · £0 booking fee</p>
    {error ? <p role="alert" className="ev-note ev-note--error">Please check your details and try again. Nothing has been charged.</p> : null}
    <form action={guestReserveAction} className="market-checkout-form">
      <input type="hidden" name="eventId" value={event.id} /><input type="hidden" name="pricingVersion" value={event.pricingVersion ?? ""} />
      <input type="hidden" name="idempotencyKey" value={newIdempotencyKey()} />
      <label>Full name<input required name="fullName" autoComplete="name" minLength={2} maxLength={120} /></label>
      <label>Email for your tickets<input required name="email" type="email" autoComplete="email" /></label>
      <label>Mobile number<input required name="mobile" type="tel" autoComplete="tel" placeholder="+44 7700 900000" pattern="\+[1-9][0-9 ()-]{7,18}" /></label>
      <label>Tickets<select required name="quantity" defaultValue="1">{Array.from({ length: Math.min(10, remaining(event)) }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></label>
      <p className="ev-note">Use the international format for your mobile number, beginning with +44 for the UK. Your details are used for this booking and ticket delivery.</p>
      <button className="market-button market-button--ink" type="submit">Continue to secure payment</button>
    </form>
    <p className="ev-note">Already have Accqui? <Link href={`/auth/signin?next=${encodeURIComponent(`/app/events/${event.id}`)}`}>Sign in to use your account</Link>. Points will be available after Rent Rewards launches.</p>
  </div></main>;
}
