"use server";

// The one place the preview writes anything.
//
// Everything the action needs about WHAT is being bought comes from the form,
// and everything about WHO is buying comes from the server. The service then
// re-derives the price from its own database anyway, so the amounts posted here
// are a claim about what the customer was shown, never an instruction about what
// to charge: a hand-edited quantity produces the service's answer, not the one
// that was typed.

import { redirect } from "next/navigation";
import { reserveTickets, ReservationRefused } from "@/lib/events/reservations";

function integer(value: FormDataEntryValue | null, fallback: number): number {
  const parsed = Number.parseInt(typeof value === "string" ? value : "", 10);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

export async function reserveAction(formData: FormData): Promise<void> {
  const eventId = String(formData.get("eventId") ?? "");
  const idempotencyKey = String(formData.get("idempotencyKey") ?? "");
  const quantity = integer(formData.get("quantity"), 1);
  const requestedPoints = integer(formData.get("points"), 0);
  const rawVersion = formData.get("pricingVersion");
  const pricingVersion = rawVersion === null || rawVersion === ""
    ? undefined
    : integer(rawVersion, 1);

  let orderId: string;
  try {
    const reservation = await reserveTickets({
      eventId, quantity, requestedPoints, pricingVersion, idempotencyKey,
    });
    orderId = reservation.id;
  } catch (error) {
    // A refusal is the customer's to read, so it travels in the URL and the
    // confirmation page renders it. Anything else is a fault and is rethrown to
    // the error boundary rather than dressed up as a booking outcome.
    if (error instanceof ReservationRefused) {
      redirect(`/app/events/${encodeURIComponent(eventId)}/checkout`
        + `?quantity=${quantity}&points=${requestedPoints}`
        + `&refused=${encodeURIComponent(error.code)}`
        + `&reason=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }
  // Outside the try: `redirect` works by throwing, so catching around it would
  // swallow the navigation.
  //
  // Reserving is not buying. The next step is payment, and the confirmation
  // screen is reached only from there — never as the immediate result of
  // holding tickets.
  redirect(`/app/events/${encodeURIComponent(eventId)}/pay?order=${encodeURIComponent(orderId)}`);
}
