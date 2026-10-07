"use server";
import { redirect } from "next/navigation";
import { reserveGuestTickets, guestCheckoutEnabled } from "@/lib/events/guest-checkout";
import { ReservationRefused } from "@/lib/events/reservations";
import { normaliseCheckoutMobile, validCheckoutMobile } from "@/lib/events/checkout-details";

export async function guestReserveAction(formData: FormData): Promise<void> {
  const eventId = String(formData.get("eventId") ?? "");
  const fullName = String(formData.get("fullName") ?? "").trim().replace(/\s+/g, " ");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const mobile = normaliseCheckoutMobile(String(formData.get("mobile") ?? ""));
  const quantity = Number(String(formData.get("quantity") ?? ""));
  const pricingVersion = Number.parseInt(String(formData.get("pricingVersion") ?? ""), 10);
  const idempotencyKey = String(formData.get("idempotencyKey") ?? "");
  const invalid = fullName.length < 2 || fullName.length > 120
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || !validCheckoutMobile(mobile);
  if (!guestCheckoutEnabled()) redirect(`/events/${encodeURIComponent(eventId)}/checkout?error=unavailable`);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10) {
    redirect(`/events/${encodeURIComponent(eventId)}/checkout?error=quantity`);
  }
  if (invalid) {
    redirect(`/events/${encodeURIComponent(eventId)}/checkout?error=details`);
  }
  let order: Awaited<ReturnType<typeof reserveGuestTickets>>;
  try {
    order = await reserveGuestTickets({ eventId, fullName, email, mobile, quantity,
      pricingVersion: Number.isSafeInteger(pricingVersion) ? pricingVersion : undefined, idempotencyKey });
  } catch (error) {
    if (error instanceof ReservationRefused) {
      redirect(`/events/${encodeURIComponent(eventId)}/checkout?error=${encodeURIComponent(error.code)}`);
    }
    // A server dependency failure must not surface as React's opaque production
    // Server Components error. Log only the error class (never checkout PII),
    // then return the customer to a recoverable, branded checkout state.
    console.error("Guest reservation could not be started", {
      errorType: error instanceof Error ? error.name : "unknown",
    });
    redirect(`/events/${encodeURIComponent(eventId)}/checkout?error=unavailable`);
  }
  // `redirect()` intentionally throws Next's internal navigation signal. Keep
  // it outside the dependency-error boundary so a successful reservation is
  // never mistaken for an unavailable checkout.
  redirect(`/events/${encodeURIComponent(eventId)}/pay?order=${encodeURIComponent(order.id)}`);
}
