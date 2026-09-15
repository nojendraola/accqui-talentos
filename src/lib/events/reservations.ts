// Server-to-server reservation calls into the Events booking service.
//
// THE BROWSER NEVER REACHES THE SERVICE. This module is `server-only`; the
// server action in the checkout page is the whole boundary, and the member
// reference it sends is chosen by configuration on the server, never by the
// page. A browser that could name its own member reference would be able to
// spend somebody else's points.
//
// DEVELOPMENT ONLY, and unable to activate itself: `eventsApiBaseUrl()` already
// returns null unless the preview guard passes, and the guard refuses in
// production outright. The member reference is likewise a development value —
// the service marks every identity it accepts this way as
// `development-unverified`, because a header is not authentication.

import "server-only";
import { randomUUID } from "node:crypto";
import { eventsApiBaseUrl } from "./catalogue";

export interface ReservationLine {
  readonly ordinal: number;
  readonly regularPence: number;
  readonly minimumPence: number;
  readonly discountPence: number;
  readonly pointsApplied: number;
  readonly payablePence: number;
}

export interface Reservation {
  readonly id: string;
  readonly eventId: string;
  readonly status: string;
  /** PENDING until ticket issuance exists. A paid order is NOT a fulfilled one,
   *  and no screen may infer issuance from payment. */
  readonly fulfilmentStatus?: string;
  readonly quantity: number;
  readonly regularPence: number;
  readonly minimumPence: number;
  readonly pointsApplied: number;
  readonly discountPence: number;
  readonly payablePence: number;
  readonly reservationExpiresAt: string;
  readonly overdue: boolean;
  readonly lines: readonly ReservationLine[];
}

/** A refusal the customer should read, as opposed to a fault. The service's
 *  codes are kept rather than flattened, so the page can say what actually
 *  happened — "sold out" and "the price changed" need different words. */
export class ReservationRefused extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ReservationRefused";
    this.code = code;
  }
}

/** The development member this preview books as.
 *
 *  A single fixed value, so the purchase limit and the points balance behave
 *  across a session the way they would for one real person. It is not a login
 *  and nothing here pretends it is. */
export function developmentMemberRef(): string {
  return process.env.EVENTS_DEV_MEMBER_REF?.trim() || "dev:preview-customer";
}

export function reservationsEnabled(): boolean {
  return eventsApiBaseUrl() !== null;
}

/** A fresh key per rendered checkout, carried in the form.
 *
 *  Re-submitting THAT form — a double-click, a refresh of the POST — returns the
 *  order already created. Loading checkout again is a new decision and gets a
 *  new key, which is the behaviour a customer expects: they can buy twice, but
 *  they cannot buy twice by accident. */
export function newIdempotencyKey(): string {
  return `checkout-${randomUUID()}`;
}

export async function reserveTickets(input: {
  eventId: string;
  quantity: number;
  requestedPoints: number;
  pricingVersion?: number;
  idempotencyKey: string;
}): Promise<Reservation> {
  const base = eventsApiBaseUrl();
  if (!base) {
    throw new ReservationRefused(
      "service_unavailable",
      "Reservations need the Events booking service. This preview is running on sample data.");
  }

  const response = await fetch(`${base}/v1/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "idempotency-key": input.idempotencyKey,
      "x-accqui-member-ref": developmentMemberRef(),
    },
    body: JSON.stringify({
      eventId: input.eventId,
      quantity: input.quantity,
      requestedPoints: input.requestedPoints,
      pricingVersion: input.pricingVersion,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body as { code?: string; message?: string } | null;
    throw new ReservationRefused(
      error?.code ?? "reservation_failed",
      error?.message ?? `The booking service returned ${response.status}.`);
  }
  return body as Reservation;
}

/**
 * The member's points, as the booking service reports them.
 *
 * A READ-THROUGH, never a stored figure: the service asks the Rewards seam and
 * this returns its answer. On fixtures there is nothing to ask and this returns
 * undefined, so the caller falls back to the sample number and says so.
 */
export async function memberPointsBalance(): Promise<
  { confirmed: number; spendable: number; source: string } | undefined
> {
  const base = eventsApiBaseUrl();
  if (!base) return undefined;
  try {
    const response = await fetch(`${base}/v1/me/points`, {
      headers: { accept: "application/json", "x-accqui-member-ref": developmentMemberRef() },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { confirmed?: unknown; spendable?: unknown; source?: unknown };
    if (!Number.isSafeInteger(body.confirmed) || !Number.isSafeInteger(body.spendable)) return undefined;
    return {
      confirmed: body.confirmed as number,
      spendable: body.spendable as number,
      source: typeof body.source === "string" ? body.source : "unknown",
    };
  } catch {
    // A balance that cannot be read must not break the page. The caller shows
    // the sample figure and the banner already says points are adapter-held.
    return undefined;
  }
}

export interface PaymentSession {
  readonly provider: string;
  readonly paymentIntentId: string;
  readonly clientSecret: string | null;
  readonly amountPence: number;
  readonly currency: string;
  readonly reused: boolean;
}

/**
 * Begin paying for a reservation.
 *
 * The amount is NOT sent: the booking service reads it from the order's frozen
 * pricing. Nothing a browser can edit reaches the payment provider.
 */
export async function beginPayment(orderId: string): Promise<PaymentSession> {
  const base = eventsApiBaseUrl();
  if (!base) {
    throw new ReservationRefused("service_unavailable",
      "Payments need the Events booking service. This preview is running on sample data.");
  }
  const response = await fetch(`${base}/v1/orders/${encodeURIComponent(orderId)}/payment`, {
    method: "POST",
    headers: { accept: "application/json", "x-accqui-member-ref": developmentMemberRef() },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body as { code?: string; message?: string } | null;
    throw new ReservationRefused(error?.code ?? "payment_failed",
      error?.message ?? `The booking service returned ${response.status}.`);
  }
  return body as PaymentSession;
}

/** Development only. The booking service refuses this whenever a real payment
 *  provider is configured, so it cannot be used to fabricate a settlement. */
export async function simulatePayment(orderId: string, outcome: string): Promise<void> {
  const base = eventsApiBaseUrl();
  if (!base) throw new ReservationRefused("service_unavailable", "The booking service is not configured.");
  const response = await fetch(
    `${base}/v1/orders/${encodeURIComponent(orderId)}/payment/simulate`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-accqui-member-ref": developmentMemberRef(),
      },
      body: JSON.stringify({ outcome }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { code?: string; message?: string } | null;
    throw new ReservationRefused(body?.code ?? "simulation_failed",
      body?.message ?? `The booking service returned ${response.status}.`);
  }
}

export async function findReservation(orderId: string): Promise<Reservation | undefined> {
  const base = eventsApiBaseUrl();
  if (!base) return undefined;
  const response = await fetch(`${base}/v1/orders/${encodeURIComponent(orderId)}`, {
    headers: { accept: "application/json", "x-accqui-member-ref": developmentMemberRef() },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return undefined;
  return (await response.json()) as Reservation;
}
