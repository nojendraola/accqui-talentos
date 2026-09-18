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
import { customerHeaders } from "./reservations";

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

/** The member's issued orders, or undefined when no booking service is
 *  configured (the page then shows its sample instead, and says so). */
export async function myIssuedTickets(): Promise<readonly IssuedOrder[] | undefined> {
  const response = await get("/v1/me/tickets");
  if (!response) return undefined;
  if (!response.ok) throw new Error(`The booking service returned ${response.status} for My tickets`);
  const body = (await response.json()) as { items?: IssuedOrder[] };
  return Array.isArray(body.items) ? body.items : [];
}

/** One order's tickets for its owner; undefined when absent or not theirs. */
export async function orderTickets(orderId: string): Promise<IssuedOrder | undefined> {
  const response = await get(`/v1/orders/${encodeURIComponent(orderId)}/tickets`);
  if (!response || !response.ok) return undefined;
  return (await response.json()) as IssuedOrder;
}
