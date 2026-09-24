"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { exchangeGuestTicketCode, guestAccessCookieName } from "@/lib/events/guest-checkout";

export interface TicketAccessState { error?: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CODE = /^[A-Za-z0-9_-]{43}$/;

export async function exchangeTicketAccess(
  _previous: TicketAccessState,
  form: FormData,
): Promise<TicketAccessState> {
  const orderId = String(form.get("orderId") ?? "").trim();
  const code = String(form.get("code") ?? "").trim();
  if (!UUID.test(orderId) || !CODE.test(code)) return { error: "This private ticket link is invalid or has expired." };

  const accessToken = await exchangeGuestTicketCode(orderId, code);
  if (!accessToken) return { error: "This private ticket link is invalid or has expired." };
  (await cookies()).set(guestAccessCookieName(orderId), accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/events",
    maxAge: 60 * 60 * 24 * 45,
  });
  redirect(`/events/tickets/continue?order=${encodeURIComponent(orderId)}`);
}
