// Server-to-server calls for Accqui EVENT ADMINISTRATION.
//
// ── THE BROWSER NEVER REACHES THE SERVICE, AND NEVER SEES THE CREDENTIAL ────
// Every call here runs in a server component or a server action. The staff
// token is read from the process environment and put in an Authorization
// header; it is never returned, never rendered, never sent to the client and
// never placed in a URL. `import "server-only"` makes a client-component import
// a build error rather than a review question.
//
// ── TWO QUESTIONS, ASKED IN ORDER ──────────────────────────────────────────
// WHO — each staff member is verified at the EXISTING authentication boundary.
// Their own signed-in session is forwarded to the Events service, which asks
// Rewards to resolve it to a durable member reference. There is one
// authentication boundary in this system and this reuses it; nothing here
// verifies a token itself.
//
// WHAT — the Events service then requires an active row in
// `ticketing.administration_grants` for that member, on every request. Being
// able to sign in is not permission to administer anything. This file cannot
// grant it, soften it, or answer it locally.
//
// ── WHAT IT IS NOT ─────────────────────────────────────────────────────────
// No Supabase session claim, `profiles.role` or partner claim is consulted
// anywhere in this file. A TalentOS administrator, a partner and a customer all
// arrive here identically and are all refused unless they hold a grant.
//
// ── FAILING CLOSED ─────────────────────────────────────────────────────────
// `administrationMode()` returns "off" unless the Events preview guard passes
// AND `EVENTS_STAFF_ADMIN` explicitly names a mode, in which case the subtree
// 404s. The service refuses independently, and its development authorizer
// cannot be constructed in production at all — one of the two refusals being a
// website flag would not be a boundary.

import "server-only";
import { eventsApiBaseUrl } from "@/lib/events/catalogue";
import { customerAccessToken } from "@/lib/rewards/gateway";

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

/** Nobody is signed in, so there is no individual to authorize.
 *
 *  Distinct from a refusal on purpose. "Sign in" and "you do not have access"
 *  are different facts and lead a person to different actions. */
export class StaffSessionRequired extends Error {
  constructor(message = "Sign in to administer Accqui events.") {
    super(message);
    this.name = "StaffSessionRequired";
  }
}

export type AdministrationMode = "session" | "development" | "off";

/**
 * How this deployment establishes who a staff member is. ONE variable, explicit,
 * with no default that switches anything on.
 *
 *   "session"     — each person is verified through the EXISTING authentication
 *                   boundary: their own signed-in session is forwarded to the
 *                   Events service, which asks Rewards who they are and then
 *                   checks their grant. This is the real path.
 *   "development" — a shared token for local work where no identity provider is
 *                   running. It is not a person, holds no grant, and the service
 *                   cannot construct its authorizer in production at all.
 *   anything else — the administration subtree does not exist.
 *
 * There is deliberately no fallback between them. A machine set to "session"
 * whose user is not signed in gets a sign-in prompt, never a shared token.
 */
export function administrationMode(): AdministrationMode {
  if (eventsApiBaseUrl() === null) return "off";
  // Compared EXACTLY, with no trimming and no case folding — the same rule the
  // preview guard and every service-side flag use. "development " with a stray
  // space is off, because an enable flag that forgives typos is an enable flag
  // that can be switched on by one.
  const mode = process.env.EVENTS_STAFF_ADMIN;
  if (mode === "session") return "session";
  if (mode === "development") return developmentStaffToken() ? "development" : "off";
  return "off";
}

/** The development staff token, or null. Never returned to a caller that could
 *  render it — only `staffHeaders` below reads it. */
function developmentStaffToken(): string | null {
  const token = process.env.EVENTS_DEV_STAFF_API_TOKEN?.trim();
  return token && token.length >= 24 ? token : null;
}

/** Who the service records as the actor on the development path. Shown in the
 *  banner so a reviewer can see these actions are attributed to a development
 *  identity, and not mistake the screen for an authenticated one. On the session
 *  path the actor is the signed-in person and the service reports it. */
export function developmentActor(): string {
  return process.env.EVENTS_DEV_STAFF_ACTOR?.trim() || "dev:local-operator";
}

export function administrationAvailable(): boolean {
  return administrationMode() !== "off";
}

/**
 * What identifies this request to the Events service.
 *
 * The same shape as `customerHeaders()` in reservations.ts, deliberately: a
 * NAMED development value wins when it is configured, otherwise the signed-in
 * person's own token, and a failure to establish either is an error rather than
 * a quiet downgrade. A screen that books — or publishes — as somebody nobody
 * chose is the thing both functions exist to prevent.
 */
async function staffHeaders(): Promise<Record<string, string>> {
  const mode = administrationMode();
  if (mode === "off") {
    throw new AdministrationError(503, "administration_unavailable",
      "Event administration is not configured on this preview.");
  }
  if (mode === "development") {
    return { authorization: `Bearer ${developmentStaffToken()}` };
  }
  try {
    return { authorization: `Bearer ${await customerAccessToken()}` };
  } catch {
    throw new StaffSessionRequired();
  }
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
  if (!base) {
    throw new AdministrationError(503, "administration_unavailable",
      "Event administration is not configured on this preview.");
  }
  // Established BEFORE the request, so a session problem is reported as a
  // session problem rather than as a refusal from the service.
  const identity = await staffHeaders();
  let response: Response;
  try {
    response = await fetch(`${base}/v1/staff/${path.replace(/^\//, "")}`, {
      method: init.method ?? "GET",
      headers: {
        ...identity,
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
  /** Marked not valid for entry by staff (migration 017). Never undone. */
  entryRevocation?: {
    at: string; by: string; note: string;
    /** Whether the event's latest door pack still lists it (a phone could still admit it). */
    doorPack?: { listedInPackVersion: number | null; message: string };
  } | null;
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

/** What is waiting for a person (payments.js attentionQueue). Acknowledged
 *  items (migration 018) are already left out by the service. */
export interface AttentionQueue {
  escalations: { provider_event_id: string; event_type: string; provider_intent_id: string | null;
    detail: string | null; received_at: string }[];
  abandoned: { id: string; kind: string; order_id: string | null; attempts: number; last_error: string | null;
    created_at: string }[];
  unresolvedDeliveries: { order_id: string; attempts: number; last_error: string | null; first_attempt_at: string | null;
    updated_at: string }[];
}

export const getAttention = () => staffCall<AttentionQueue>("orders/attention");

export const listAudit = (eventId: string) =>
  staffCall<{ items: StaffAuditEntry[] }>(`events/${encodeURIComponent(eventId)}/audit`)
    .then((r) => r.items);

/* ── Who may administer ──────────────────────────────────────────────────── */

export interface AdministrationActor {
  ref: string;
  /** `rewards-verified` for a real person, `development` for the shared token.
   *  Rendered in the banner, so a screen can never imply a verification that
   *  did not happen. */
  source: string;
  scope: string | null;
}

export interface AdministrationGrant {
  memberRef: string;
  role: string;
  grantedBy: string;
  grantedAt: string;
  revokedBy: string | null;
  revokedAt: string | null;
}

/** Who this request is, and who else holds access. A READ: there is no endpoint
 *  that writes grants, because the serving role cannot write that table. */
export const administrationAccess = () =>
  staffCall<{ actor: AdministrationActor; grants: AdministrationGrant[] }>("administration");
