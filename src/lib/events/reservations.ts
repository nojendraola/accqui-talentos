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
import { supabaseServer } from "@/lib/supabase/server";
import { randomUUID } from "node:crypto";
import { eventsApiBaseUrl } from "./catalogue";
import { customerAccessToken, ensureRewardsMembership, RewardsGatewayError } from "@/lib/rewards/gateway";
import { isEventsSurfaceEnabled, PREVIEW_AVAILABLE_POINTS } from "./preview-fixtures";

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
  readonly currency?: string;
  /** NOT_REQUIRED | PENDING | HELD | FAILED | REDEEMED */
  readonly pointsHoldStatus?: string;
  readonly paymentAttemptRef?: string | null;
  readonly createdAt?: string;
  readonly reservationExpiresAt: string;
  readonly overdue: boolean;
  readonly lines: readonly ReservationLine[];
  /** The event as it is now, whatever its status. Present on a single-order
   *  read, so the order's own pages survive the event leaving the catalogue. */
  readonly event?: OrderEvent;
}

export interface OrderEvent {
  readonly id: string;
  readonly title: string;
  readonly venueName: string;
  readonly venueCity: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly timezone: string;
  /** DRAFT | PUBLISHED | SALES_CLOSED | CANCELLED */
  readonly status: string;
}

/** What an order's own pages show about its event. */
export interface OrderPageEvent {
  readonly id: string;
  readonly title: string;
  readonly venueName: string;
  readonly city: string;
  readonly startsAt: string;
  /** Set only when drawn from the order (the event has left the catalogue):
   *  SALES_CLOSED or CANCELLED. Absent for a published event. */
  readonly status?: string;
}

/**
 * The event for an order's confirmation or payment page. The published
 * catalogue when the event is still in it; otherwise the summary returned with
 * the customer's OWN order, so closing sales or cancelling an event does not
 * turn a customer's order page into "Page not found" mid-checkout.
 */
export function orderPageEvent(
  catalogue: { id: string; title: string; venueName: string; city: string; startsAt: string } | undefined,
  reservation: Pick<Reservation, "eventId" | "event"> | undefined,
): OrderPageEvent | undefined {
  if (catalogue && (!reservation || catalogue.id === reservation.eventId)) return catalogue;
  const event = reservation?.event;
  if (!event || event.id !== reservation.eventId) return undefined;
  return { id: event.id, title: event.title, venueName: event.venueName, city: event.venueCity,
    startsAt: event.startsAt, status: event.status };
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

/** Nobody could be identified for this request. Signing in fixes it. */
export class CustomerSessionRequired extends Error {
  constructor(message = "Sign in to book tickets.") {
    super(message);
    this.name = "CustomerSessionRequired";
  }
}

/**
 * The identity authority could not be REACHED, so whether this customer is
 * signed in is unknown.
 *
 * Deliberately a different class from `CustomerSessionRequired`, because the
 * two need opposite responses. Sending someone to sign in during an outage
 * asks them to do the one thing that also cannot work, and lands them back
 * here the moment they try — a loop that blames the customer for our problem.
 * This one waits and offers a retry.
 */
export class CustomerIdentityUnavailable extends Error {
  constructor(message = "We could not check your sign-in just now.") {
    super(message);
    this.name = "CustomerIdentityUnavailable";
  }
}

/**
 * The development member this preview books as.
 *
 * A single fixed value, so order history and the points balance behave across a
 * session the way they would for one real person. It is NOT a login and nothing
 * here pretends it is — which is why it must be asked for explicitly
 * (`EVENTS_DEV_MEMBER_REF`) and is never reached by falling back from a real
 * session that failed. A header is not authentication; a header that appears
 * when authentication breaks is worse, because then it is authentication.
 */
export function developmentMemberRef(): string | null {
  const configured = process.env.EVENTS_DEV_MEMBER_REF?.trim();
  return configured && configured.length > 0 ? configured : null;
}

/**
 * How this request proves who the customer is.
 *
 * The signed-in customer's own session, obtained through the SAME server-side
 * interface the Rewards gateway uses — there is one way to establish a customer
 * here, not two. The Events service verifies it itself with the identity
 * authority; this only carries it.
 *
 * The development reference is a separate, explicitly configured branch. When
 * neither exists the call does not happen: no anonymous booking, and no quiet
 * demotion from "signed in" to "some development member".
 */
export async function customerHeaders(): Promise<Record<string, string>> {
  if (!isEventsSurfaceEnabled()) throw new ReservationRefused("service_unavailable", "This purchase is unavailable.");
  const developmentRef = developmentMemberRef();
  if (developmentRef) return { "x-accqui-member-ref": developmentRef };
  try {
    const token = await customerAccessToken();
    // A first-ever visit can reach an Events call before the Rewards layout
    // has created this customer's membership. See ensureRewardsMembership.
    await ensureRewardsMembership();
    return { authorization: `Bearer ${token}` };
  } catch (error) {
    // 503 means the authority could not be reached, so we do not know whether
    // they are signed in. Anything else is an answer: they are not.
    if (error instanceof RewardsGatewayError && error.status === 503) {
      throw new CustomerIdentityUnavailable();
    }
    throw new CustomerSessionRequired();
  }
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

/** The shared secret the booking service checks before believing an address we
 *  assert. Server-only, never rendered, and absent simply means no ticket email
 *  — never a failed booking. */
function contactAssertion(): string | null {
  const token = process.env.EVENTS_CONTACT_ASSERTION_TOKEN?.trim();
  return token && token.length >= 24 ? token : null;
}

/**
 * The signed-in account's address, as the identity provider verified it.
 *
 * `getClaims()` is the verified read — the same one the Rewards gateway
 * cross-checks its subject against. An unverified address is treated as absent
 * rather than used: a ticket email sent to an address nobody proved belongs to
 * the buyer is worse than no ticket email, because the tickets themselves are
 * safe in My tickets either way.
 *
 * Returns null on any doubt. Never throws: a failure to read an address must
 * not fail a booking.
 */
async function verifiedAccountEmail(): Promise<string | null> {
  try {
    const supabase = await supabaseServer();
    const { data, error } = await supabase.auth.getClaims();
    if (error) return null;
    const claims = data?.claims as { email?: unknown; email_verified?: unknown } | undefined;
    const email = typeof claims?.email === "string" ? claims.email.trim() : "";
    if (!email || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    // Where the provider tells us, honour it. Absent is not treated as false:
    // some providers omit the claim for accounts they only ever confirm.
    if (claims?.email_verified === false) return null;
    return email;
  } catch {
    return null;
  }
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
      // Proves this reserve came from OUR SERVER, not from somebody holding a
      // customer token. Without it the booking service drops `deliveryEmail`,
      // because a verified customer proves who is asking and not that the
      // address they supplied is theirs.
      ...(contactAssertion() ? { "x-accqui-contact-assertion": contactAssertion() as string } : {}),
      ...(await customerHeaders()),
    },
    body: JSON.stringify({
      eventId: input.eventId,
      quantity: input.quantity,
      requestedPoints: input.requestedPoints,
      pricingVersion: input.pricingVersion,
      // Where to send the tickets, read SERVER-SIDE from the signed-in session.
      // There is deliberately no browser field for this and none may be added:
      // an address a visitor could type is an address anybody could type, and
      // the tickets would go there. Absent (no session, or an account with no
      // address) is allowed — the booking still succeeds and the tickets are
      // still owned; only the email is undeliverable, visibly.
      deliveryEmail: await verifiedAccountEmail(),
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
 * The member's points, as the ONE authority reports them — or an explicit
 * statement that they are not available.
 *
 *   sample       no booking service is configured. The invented balance, which
 *                every screen labels as sample. The ONLY mode fixtures appear in.
 *   live         read through the booking service from the Rewards seam
 *                (`source` says which implementation answered).
 *   unavailable  the service is configured but the read failed. Screens say so
 *                and apply no points. They NEVER substitute the sample figure:
 *                a made-up balance next to a real booking is how a customer is
 *                shown points they do not have.
 *
 * `held` is confirmed − available: points encumbered by checkouts in progress
 * (or any other pending debit). They are still the member's; they are shown so
 * they read as held rather than lost.
 */
export type PointsBalance =
  | { readonly mode: "sample"; readonly available: number }
  | {
    readonly mode: "live";
    readonly confirmed: number;
    readonly available: number;
    readonly held: number;
    readonly source: string;
  }
  | { readonly mode: "unavailable" };

export async function memberPointsBalance(): Promise<PointsBalance> {
  const base = eventsApiBaseUrl();
  if (!base) return { mode: "sample", available: PREVIEW_AVAILABLE_POINTS };
  try {
    const response = await fetch(`${base}/v1/me/points`, {
      headers: { accept: "application/json", ...(await customerHeaders()) },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return { mode: "unavailable" };
    const body = (await response.json()) as {
      confirmed?: unknown; spendable?: unknown; held?: unknown; source?: unknown;
    };
    if (!Number.isSafeInteger(body.confirmed) || !Number.isSafeInteger(body.spendable)) {
      return { mode: "unavailable" };
    }
    const confirmed = body.confirmed as number;
    const available = body.spendable as number;
    return {
      mode: "live",
      confirmed,
      available,
      held: Number.isSafeInteger(body.held) ? (body.held as number) : Math.max(0, confirmed - available),
      source: typeof body.source === "string" ? body.source : "unknown",
    };
  } catch {
    return { mode: "unavailable" };
  }
}

/** Orders still in checkout: reserved or with a payment attempt open. Their
 *  prices are FROZEN and any points are already held for them, so resuming one
 *  continues that order — it is never re-quoted against today's balance.
 *  Undefined in sample mode or when the list cannot be read. */
export async function inProgressOrders(eventId?: string): Promise<readonly Reservation[] | undefined> {
  const base = eventsApiBaseUrl();
  if (!base) return undefined;
  try {
    const response = await fetch(`${base}/v1/orders`, {
      headers: { accept: "application/json", ...(await customerHeaders()) },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { items?: Reservation[] };
    return (body.items ?? []).filter((order) =>
      (order.status === "RESERVED" || order.status === "PENDING_PAYMENT")
      && (eventId === undefined || order.eventId === eventId));
  } catch {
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
    headers: { accept: "application/json", ...(await customerHeaders()) },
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
        ...(await customerHeaders()),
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
    headers: { accept: "application/json", ...(await customerHeaders()) },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return undefined;
  return (await response.json()) as Reservation;
}
