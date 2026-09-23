// Server-to-server reads of issued tickets from the Events booking service.
//
// THE BROWSER NEVER NAMES A MEMBER. This module is `server-only`; the member
// reference is the development value chosen by server configuration, and the
// booking service filters every ticket read on it in SQL. A direct link to
// somebody else's order returns "not found" from the service, whatever this
// page does.
//
// DEVELOPMENT ONLY: `eventsApiBaseUrl()` is null unless the preview guard
// passes, and the guard refuses in production.

import "server-only";
import { eventsApiBaseUrl } from "./catalogue";
import {
  CustomerIdentityUnavailable,
  CustomerSessionRequired,
  customerHeaders,
} from "./reservations";

export interface IssuedTicket {
  readonly id: string;
  readonly reference: string;
  readonly ordinal: number;
  readonly ofCount: number;
  readonly status: string;
  readonly trustDomain: string;
  /** The QR payload. Returned by the service to the ticket's owner only. */
  readonly credential: string;
  readonly payablePence: number;
  readonly pointsApplied: number;
  readonly issuedAt: string;
  readonly validForEntry: boolean;
  readonly label: string;
  /** Set when staff marked this ticket not valid for entry (migration 017). */
  readonly entryRevokedAt?: string | null;
}

export interface IssuedOrder {
  readonly orderId: string;
  readonly fulfilmentStatus: string;
  readonly issuedAt: string | null;
  readonly event: {
    readonly id: string;
    readonly title: string;
    readonly startsAt: string;
    readonly venueName: string;
    readonly venueAddress: string;
    readonly venueCity: string;
  };
  readonly tickets: readonly IssuedTicket[];
}

async function get(path: string): Promise<Response | undefined> {
  const base = eventsApiBaseUrl();
  if (!base) return undefined;
  return fetch(`${base}${path}`, {
    // My tickets is the same customer, proved the same way as the booking that
    // produced them; the service answers 404 for anybody else's order.
    headers: { accept: "application/json", ...(await customerHeaders()) },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
}

/**
 * The booking service's own verdict on the session we just sent it.
 *
 * `customerHeaders()` can only say whether a token could be BUILT. Whether it
 * is still good is the service's answer, and it distinguishes the two cases
 * that matter: 401 (this session is not usable) and 503 `identity_unavailable`
 * (the service could not reach the identity authority, so nobody knows).
 *
 * This mirrors the service's own vocabulary rather than inventing one:
 * `authorization.js` already separates `AuthenticationError` (401) from
 * `IdentityUnavailableError` (503) for exactly this reason — "collapsing them
 * signs every customer out for somebody else's outage".
 *
 * Found by testing rather than by reading: a token this process could still
 * verify against a cached key set was refused by the service, and the page
 * showed a generic "something went wrong" instead of sending the customer to
 * sign in. A local check passing is not the same as the session working.
 */
async function raiseForSession(response: Response): Promise<never> {
  if (response.status === 401) throw new CustomerSessionRequired();
  if (response.status === 503) {
    // `code`, as the service serialises it (api.js: `code: error?.code`).
    const code = await response
      .clone()
      .json()
      .then((body: { code?: unknown }) => body?.code)
      .catch(() => undefined);
    if (code === "identity_unavailable") throw new CustomerIdentityUnavailable();
  }
  // Anything else stays unexplained: it reaches the journey's error boundary,
  // which shows a digest and no detail.
  throw new Error(`The booking service returned ${response.status} for My tickets`);
}

/** The member's issued orders, or undefined when no booking service is
 *  configured (the page then shows its sample instead, and says so). */
export async function myIssuedTickets(): Promise<readonly IssuedOrder[] | undefined> {
  const response = await get("/v1/me/tickets");
  if (!response) return undefined;
  if (!response.ok) await raiseForSession(response);
  const body = (await response.json()) as { items?: IssuedOrder[] };
  return Array.isArray(body.items) ? body.items : [];
}

/** One order's tickets for its owner; undefined when absent or not theirs. */
export async function orderTickets(orderId: string): Promise<IssuedOrder | undefined> {
  const response = await get(`/v1/orders/${encodeURIComponent(orderId)}/tickets`);
  if (!response || !response.ok) return undefined;
  return (await response.json()) as IssuedOrder;
}
