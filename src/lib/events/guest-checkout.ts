import "server-only";
import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { eventsApiBaseUrl } from "./catalogue";
import { ReservationRefused, type PaymentSession, type Reservation } from "./reservations";
import type { IssuedOrder } from "./tickets";

export function isGuestCheckoutEnabled(): boolean {
  return process.env.EVENTS_GUEST_CHECKOUT_ENABLED === "true";
}

export function guestTicketLimit(): number {
  const raw = process.env.EVENTS_GUEST_MAX_TICKETS_PER_ORDER?.trim();
  if (!raw) return 6;
  const parsed = /^\d{1,2}$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 20 ? parsed : 6;
}

export function guestAccessCookieName(orderId: string): string {
  return `accqui_guest_${orderId.replaceAll("-", "")}`;
}

function websiteToken(): string {
  const value = process.env.EVENTS_GUEST_WEBSITE_TOKEN?.trim();
  if (!value || value.length < 32) {
    throw new ReservationRefused("guest_checkout_unavailable", "Guest checkout is not configured.");
  }
  return value;
}

async function accessToken(orderId: string, supplied?: string): Promise<string | null> {
  if (supplied) return supplied;
  return (await cookies()).get(guestAccessCookieName(orderId))?.value ?? null;
}

async function guestFetch(orderId: string, path = "", init: RequestInit = {}, supplied?: string) {
  const base = eventsApiBaseUrl();
  const token = await accessToken(orderId, supplied);
  if (!base || !token || !isGuestCheckoutEnabled()) return undefined;
  return fetch(`${base}/v1/guest/orders/${encodeURIComponent(orderId)}${path}`, {
    ...init,
    headers: { accept: "application/json", authorization: `Guest ${token}`, ...init.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
}

export async function reserveGuestTickets(input: {
  fullName: string;
  email: string;
  mobile: string;
  eventId: string;
  quantity: number;
  pricingVersion?: number;
  termsAccepted: true;
}): Promise<{ order: Reservation; accessToken: string }> {
  const base = eventsApiBaseUrl();
  if (!base || !isGuestCheckoutEnabled()) {
    throw new ReservationRefused("guest_checkout_unavailable", "Guest checkout is not available.");
  }
  const response = await fetch(`${base}/v1/guest/orders`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "idempotency-key": `guest-checkout-${randomUUID()}`,
      "x-accqui-guest-website": websiteToken(),
    },
    body: JSON.stringify({ ...input, guestRef: `guest:${randomUUID()}`, requestedPoints: 0 }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => null) as {
    order?: Reservation; accessToken?: string; code?: string; message?: string;
  } | null;
  if (!response.ok || !body?.order || !body.accessToken) {
    throw new ReservationRefused(body?.code ?? "guest_reservation_failed",
      body?.message ?? "Your tickets could not be reserved.");
  }
  return { order: body.order, accessToken: body.accessToken };
}

export async function exchangeGuestTicketCode(orderId: string, code: string): Promise<string | undefined> {
  const base = eventsApiBaseUrl();
  if (!base || !isGuestCheckoutEnabled()) return undefined;
  const response = await fetch(`${base}/v1/guest/access/exchange`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "x-accqui-guest-website": websiteToken(),
    },
    body: JSON.stringify({ orderId, code }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => null) as { accessToken?: string } | null;
  return response.ok ? body?.accessToken : undefined;
}

export async function findGuestReservation(orderId: string, suppliedToken?: string): Promise<Reservation | undefined> {
  const response = await guestFetch(orderId, "", {}, suppliedToken);
  if (!response?.ok) return undefined;
  return response.json() as Promise<Reservation>;
}

export async function beginGuestPayment(orderId: string): Promise<PaymentSession> {
  const response = await guestFetch(orderId, "/payment", { method: "POST" });
  const body = await response?.json().catch(() => null) as {
    code?: string; message?: string;
  } | PaymentSession | null;
  if (!response?.ok) {
    const error = body as { code?: string; message?: string } | null;
    throw new ReservationRefused(error?.code ?? "payment_failed",
      error?.message ?? "Payment could not be started.");
  }
  return body as PaymentSession;
}

export async function guestOrderTickets(orderId: string): Promise<IssuedOrder | undefined> {
  const response = await guestFetch(orderId, "/tickets");
  if (!response?.ok) return undefined;
  return response.json() as Promise<IssuedOrder>;
}
