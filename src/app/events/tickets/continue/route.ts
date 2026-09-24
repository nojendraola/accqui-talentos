import { NextRequest, NextResponse } from "next/server";
import { findGuestReservation } from "@/lib/events/guest-checkout";

export async function GET(request: NextRequest) {
  const orderId = request.nextUrl.searchParams.get("order") ?? "";
  const order = orderId ? await findGuestReservation(orderId) : undefined;
  const destination = order
    ? `/events/${encodeURIComponent(order.eventId)}/confirmation?order=${encodeURIComponent(orderId)}`
    : "/events?ticket=invalid";
  return NextResponse.redirect(new URL(destination, request.url), {
    headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}
