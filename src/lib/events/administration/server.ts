// Server-to-server calls for Accqui EVENT ADMINISTRATION.
//
// ── THE BROWSER NEVER REACHES THE SERVICE, AND NEVER SEES THE CREDENTIAL ────
// Every call here runs in a server component or a server action. The staff
// token is read from the process environment and put in an Authorization
// header; it is never returned, never rendered, never sent to the client and
// never placed in a URL. `import "server-only"` makes a client-component import
// a build error rather than a review question.
//
// ── THIS IS A DEVELOPMENT SURFACE, AND IT FAILS CLOSED ─────────────────────
// `administrationAvailable()` requires THREE independent things, none of them a
// default:
//   1. the Events preview guard (NODE_ENV !== "production" AND
//      EVENTS_PREVIEW_ENABLED === "true") — via `eventsApiBaseUrl()`;
//   2. EVENTS_DEV_STAFF_ADMIN === "true", exactly;
//   3. EVENTS_DEV_STAFF_API_TOKEN, set and at least 24 characters.
// With any of them missing the whole subtree 404s. The service refuses too: its
// production authorizer throws on every request and its development authorizer
// cannot be constructed in production at all. Two independent refusals, because
// one of them being a website flag is not a boundary.
//
// ── WHAT THIS IS NOT ───────────────────────────────────────────────────────
// It is not a staff identity. A shared bearer token proves that whoever holds
// it configured this preview; it does not say who they are, and the service
// labels the actor `development` for exactly that reason. Real staff identity —
// per-person, per-role, revocable — is a separate increment. Nothing here is a
// step towards granting every TalentOS admin these powers: no Supabase session,
// no `profiles.role` and no partner claim is consulted anywhere in this file.

import "server-only";
import { eventsApiBaseUrl } from "@/lib/events/catalogue";

export class AdministrationError extends Error {
  readonly code: string;
  readonly status: number;
  /** Field-level problems from the service's 422, so a form can show each
   *  message beside the input that caused it rather than one generic banner. */
  readonly fields: readonly { field: string; message: string }[];

  constructor(status: number, code: string, message: string,
    fields: readonly { field: string; message: string }[] = []) {
    super(message);
    this.name = "AdministrationError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

/** The development staff token, or null. Never returned to a caller that could
 *  render it — only `staffCall` below reads it. */
function staffToken(): string | null {
  if (process.env.EVENTS_DEV_STAFF_ADMIN !== "true") return null;
  const token = process.env.EVENTS_DEV_STAFF_API_TOKEN?.trim();
  return token && token.length >= 24 ? token : null;
}

/** Who the service will record as the actor. Shown in the banner so a reviewer
 *  can see that these actions are attributed to a development identity, and not
 *  mistake the screen for an authenticated one. */
export function administrationActor(): string {
  return process.env.EVENTS_DEV_STAFF_ACTOR?.trim() || "dev:local-operator";
}

export function administrationAvailable(): boolean {
  return eventsApiBaseUrl() !== null && staffToken() !== null;
}

async function parse(response: Response): Promise<unknown> {
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    throw new AdministrationError(
      response.status,
      typeof body.code === "string" ? body.code : "error",
      typeof body.message === "string" ? body.message : "The Events service refused the request.",
      Array.isArray(body.fields) ? body.fields as { field: string; message: string }[] : [],
    );
  }
  return body;
}

export async function staffCall<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const base = eventsApiBaseUrl();
  const token = staffToken();
  if (!base || !token) {
    throw new AdministrationError(503, "administration_unavailable",
      "Event administration is not configured on this preview.");
  }
  let response: Response;
  try {
    response = await fetch(`${base}/v1/staff/${path.replace(/^\//, "")}`, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      // Allocation and status change by the second, and an administrator acting
      // on a cached page is how two people overwrite each other.
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Unreachable is not refused. Saying "you do not have access" when the
    // service is simply down sends an administrator to look for the wrong
    // problem.
    throw new AdministrationError(503, "administration_unreachable",
      "The Events service could not be reached.");
  }
  return await parse(response) as T;
}

/* ── The shapes the screens read ─────────────────────────────────────────────
 *
 * Only the fields the screens use are declared. Anything else the service sends
 * is ignored rather than silently trusted, the same discipline the customer
 * catalogue uses. */

export type EventStatus = "DRAFT" | "PUBLISHED" | "SALES_CLOSED" | "CANCELLED";

export interface StaffEvent {
  id: string;
  status: EventStatus;
  title: string;
  description: string;
  artworkObject: string | null;
  venue: { name: string; address: string; city: string };
  startsAt: string;
  endsAt: string;
  timezone: string;
  entryConditions: string[];
  regularPence: number;
  minimumPence: number;
  salesOpenAt: string | null;
  salesCloseAt: string | null;
  version: number;
  pricingVersion: number;
  allocation: number;
  held: number;
  committed: number;
  remaining: number;
}

export interface StaffOrderSummary {
  id: string;
  eventId: string;
  status: string;
  quantity: number;
  payablePence: number;
  pointsApplied: number;
  currency: string;
  memberRef: string;
  ticketCount: number;
  fulfilmentStatus: string;
  pointsHoldStatus: string;
  overdue: boolean;
  reservationExpiresAt: string;
  paidAt: string | null;
  createdAt: string;
}

export interface StaffOrderLine {
  ordinal: number;
  regularPence: number;
  minimumPence: number;
  discountPence: number;
  pointsApplied: number;
  payablePence: number;
}

export interface StaffTicket {
  id: string;
  reference: string;
  ordinal: number;
  ofCount: number;
  status: string;
  trustDomain: string;
  memberRef: string;
  issuedAt: string;
  validForEntry: boolean;
  label: string;
  orderId?: string;
  eventId?: string;
  eventTitle?: string;
}

export interface StaffAuditEntry {
  occurred_at: string;
  actor_ref: string;
  action: string;
  outcome: string;
  reason: string | null;
  safe_payload: Record<string, unknown> | null;
}

export const listEvents = () =>
  staffCall<{ items: StaffEvent[] }>("events").then((r) => r.items);

export const getEvent = (eventId: string) =>
  staffCall<StaffEvent>(`events/${encodeURIComponent(eventId)}`);

export const listEventOrders = (eventId: string) =>
  staffCall<{ items: StaffOrderSummary[] }>(`events/${encodeURIComponent(eventId)}/orders`)
    .then((r) => r.items);

export const getOrder = (orderId: string) =>
  staffCall<{ order: StaffOrderSummary & { lines: StaffOrderLine[] }; tickets: StaffTicket[] }>(
    `orders/${encodeURIComponent(orderId)}`);

export const findTicketsByReference = (reference: string) =>
  staffCall<{ items: StaffTicket[] }>(`tickets?reference=${encodeURIComponent(reference)}`)
    .then((r) => r.items);

export const listAudit = (eventId: string) =>
  staffCall<{ items: StaffAuditEntry[] }>(`events/${encodeURIComponent(eventId)}/audit`)
    .then((r) => r.items);
