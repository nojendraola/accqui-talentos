"use server";

// Development-only: drive the simulated provider to an outcome.
//
// It calls the booking service's development simulation route, which emits a
// SIGNED webhook into the ordinary webhook handler. The point is that the
// signature verification, duplicate detection, ordering checks, amount check
// and outbox all run exactly as they would in production — only the provider
// is simulated.
//
// With a real Stripe key configured this does nothing: the service refuses the
// simulation route outright, because there is a real payment to complete.

import { redirect } from "next/navigation";
import { simulatePayment } from "@/lib/events/reservations";

export async function simulatePaymentAction(
  eventId: string, orderId: string, outcome: string,
): Promise<void> {
  await simulatePayment(orderId, outcome);
  redirect(`/app/events/${encodeURIComponent(eventId)}/confirmation?order=${encodeURIComponent(orderId)}`);
}
