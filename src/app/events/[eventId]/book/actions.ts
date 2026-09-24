"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  guestAccessCookieName,
  reserveGuestTickets,
} from "@/lib/events/guest-checkout";
import { ReservationRefused } from "@/lib/events/reservations";

export interface GuestCheckoutState {
  error?: string;
  fields?: { fullName?: string; email?: string; mobile?: string };
  fieldErrors?: Partial<Record<"quantity" | "fullName" | "email" | "mobile" | "terms", string>>;
}

function text(form: FormData, key: string, max: number) {
  return String(form.get(key) ?? "").trim().slice(0, max);
}

export async function reserveGuestAction(
  _previous: GuestCheckoutState,
  form: FormData,
): Promise<GuestCheckoutState> {
  const eventId = text(form, "eventId", 100);
  const fullName = text(form, "fullName", 120).replace(/\s+/g, " ");
  const email = text(form, "email", 320).toLowerCase();
  const mobile = text(form, "mobile", 25).replace(/\s+/g, " ");
  const quantity = Number.parseInt(text(form, "quantity", 8), 10);
  const pricingVersionRaw = text(form, "pricingVersion", 12);
  const pricingVersion = pricingVersionRaw ? Number.parseInt(pricingVersionRaw, 10) : undefined;
  const fields = { fullName, email, mobile };

  if (fullName.length < 2) {
    return { error: "Check your booking details.", fields, fieldErrors: { fullName: "Enter your full name." } };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Check your booking details.", fields, fieldErrors: { email: "Enter a valid email address." } };
  }
  if (!/^\+?[0-9][0-9 ()-]{7,24}$/.test(mobile)) {
    return { error: "Check your booking details.", fields, fieldErrors: { mobile: "Enter a valid mobile number." } };
  }
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    return { error: "Check your booking details.", fields, fieldErrors: { quantity: "Choose at least one ticket." } };
  }
  if (form.get("terms") !== "accepted") {
    return { error: "Check your booking details.", fields, fieldErrors: { terms: "Accept the event terms to continue." } };
  }

  let result;
  try {
    result = await reserveGuestTickets({
      fullName, email, mobile, eventId, quantity, pricingVersion, termsAccepted: true,
    });
  } catch (error) {
    return {
      error: error instanceof ReservationRefused ? error.message : "Checkout could not be started. Please try again.",
      fields,
    };
  }

  (await cookies()).set(guestAccessCookieName(result.order.id), result.accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/events",
    maxAge: 60 * 60 * 24 * 45,
  });
  redirect(`/events/${encodeURIComponent(eventId)}/pay?order=${encodeURIComponent(result.order.id)}`);
}
