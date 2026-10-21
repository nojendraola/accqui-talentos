import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { eventsApiBaseUrl } from "./catalogue";
import { isEventsSurfaceEnabled } from "./preview-fixtures";
import type { OrderEvent, PaymentSession, Reservation } from "./reservations";
import { ReservationRefused } from "./reservations";

const COOKIE = "__Host-accqui_event_guest";

function secret(): string {
  const value = process.env.EVENTS_GUEST_CHECKOUT_TOKEN?.trim();
  if (!value || value.length < 32) throw new Error("Guest checkout is not configured");
  return value;
}
function sign(ref: string): string { return createHmac("sha256", secret()).update(ref).digest("base64url"); }
function valid(value: string | undefined): string | null {
  if (!value) return null;
  const [ref, signature] = value.split(".");
  if (!/^guest:[0-9a-f-]{36}$/i.test(ref ?? "") || !signature) return null;
  const expected = Buffer.from(sign(ref));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? ref : null;
}
export async function guestRef({ create = false } = {}): Promise<string | null> {
  if (!isEventsSurfaceEnabled()) return null;
  const jar = await cookies();
  const existing = valid(jar.get(COOKIE)?.value);
  if (existing || !create) return existing;
  const ref = `guest:${randomUUID()}`;
  jar.set(COOKIE, `${ref}.${sign(ref)}`, {
    httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30,
  });
  return ref;
}
async function headers(create = false): Promise<Record<string, string>> {
  const ref = await guestRef({ create });
  if (!ref) throw new ReservationRefused("guest_session_missing", "Your checkout session has expired. Please start again.");
  return { "x-accqui-guest-ref": ref, "x-accqui-guest-assertion": secret() };
}
async function call<T>(path: string, init: RequestInit = {}, create = false): Promise<T> {
  const base = eventsApiBaseUrl();
  if (!base) throw new ReservationRefused("service_unavailable", "Ticket checkout is temporarily unavailable.");
  const response = await fetch(`${base}${path}`, {
    ...init, cache: "no-store", signal: AbortSignal.timeout(15_000),
    headers: { accept: "application/json", ...(init.headers ?? {}), ...(await headers(create)) },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ReservationRefused(body?.code ?? "checkout_failed", body?.message ?? "Checkout could not be completed.");
  return body as T;
}

/**
 * Read the order Stripe just returned to without relying on the browser's
 * guest cookie. Safari/Chrome can legitimately omit that cookie after the
 * cross-site Checkout round trip. The Events API still requires both the
 * server-only assertion and Stripe's unguessable, order-bound Session id.
 */
async function confirmationCall<T>(path: string): Promise<T> {
  const base = eventsApiBaseUrl();
  if (!base) throw new ReservationRefused("service_unavailable", "Ticket confirmation is temporarily unavailable.");
  const response = await fetch(`${base}${path}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
    headers: { accept: "application/json", "x-accqui-guest-assertion": secret() },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ReservationRefused(
    body?.code ?? "confirmation_unavailable",
    body?.message ?? "Your booking could not be confirmed just now.",
  );
  return body as T;
}
export function guestCheckoutEnabled(): boolean {
  return Boolean(eventsApiBaseUrl() && process.env.EVENTS_GUEST_CHECKOUT_TOKEN?.trim());
}
export async function reserveGuestTickets(input: {
  eventId: string; quantity: number; pricingVersion?: number; idempotencyKey: string;
  fullName: string; email: string; mobile: string;
}): Promise<Reservation> {
  return call<Reservation>("/v1/orders", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": input.idempotencyKey },
    body: JSON.stringify({ eventId: input.eventId, quantity: input.quantity, requestedPoints: 0,
      pricingVersion: input.pricingVersion, deliveryContact: {
        fullName: input.fullName, email: input.email, mobile: input.mobile,
      } }),
  }, true);
}
export const findGuestReservation = (orderId: string) => call<Reservation>(`/v1/orders/${encodeURIComponent(orderId)}`);
export type GuestCheckoutConfirmation = Pick<Reservation,
  "id" | "eventId" | "status" | "fulfilmentStatus" | "quantity" | "payablePence" | "currency"> & {
    readonly event?: OrderEvent;
  };
export const findGuestCheckoutConfirmation = (orderId: string, checkoutSessionId: string) =>
  confirmationCall<GuestCheckoutConfirmation>(`/v1/orders/${encodeURIComponent(orderId)}/confirmation?session_id=${encodeURIComponent(checkoutSessionId)}`);
export const beginGuestPayment = (orderId: string) => call<PaymentSession>(`/v1/orders/${encodeURIComponent(orderId)}/payment`, { method: "POST" });
export type HostedCheckoutSession = {
  provider: "stripe";
  checkoutSessionId: string;
  url: string;
  amountPence: number;
  currency: string;
  reused: boolean;
};
export const beginGuestHostedCheckout = (orderId: string) =>
  call<HostedCheckoutSession>(`/v1/orders/${encodeURIComponent(orderId)}/payment/hosted`, { method: "POST" });
