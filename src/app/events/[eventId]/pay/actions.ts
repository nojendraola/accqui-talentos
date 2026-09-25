"use server";

import { beginGuestHostedCheckout, beginGuestPayment } from "@/lib/events/guest-checkout";

export async function startGuestWalletPayment(orderId: string) {
  return beginGuestPayment(orderId);
}

export async function startGuestHostedCheckout(orderId: string) {
  const checkout = await beginGuestHostedCheckout(orderId);
  const destination = new URL(checkout.url);
  if (destination.protocol !== "https:" || destination.hostname !== "checkout.stripe.com") {
    throw new Error("Stripe returned an unsafe checkout address.");
  }
  return checkout.url;
}
