// Server-to-server calls for offline scanning: event staff management and the
// scanner device proxy.
//
// THE BROWSER NEVER REACHES THE SERVICE. Staff pages call it through server
// actions; the phone calls same-origin route handlers that forward a fixed
// allow-list of device paths. DEVELOPMENT ONLY: `eventsApiBaseUrl()` returns
// null unless the preview guard passes, and the guard refuses in production.
//
// ── WHO IS AT THE DOOR ─────────────────────────────────────────────────────
// `EVENTS_EVENT_STAFF_AUTH` names the mode EXACTLY — no trimming, no case
// folding, no default that switches anything on:
//
//   "session"     — the signed-in person's OWN session is forwarded, and the
//                   Events service resolves it through the same interface that
//                   identifies customers and administrators. This is the real
//                   path.
//   "development" — a reference chosen by server configuration
//                   (EVENTS_DEV_EVENT_STAFF_REF), labelled unverified by the
//                   service and impossible to construct in production.
//
// There is no fallback between them. A machine set to "session" whose user is
// not signed in gets a sign-in prompt, never a configured reference.
//
// Either way the service requires a per-event grant for every action, so this
// module identifies and never authorises.

import "server-only";
import { eventsApiBaseUrl } from "@/lib/events/catalogue";
import { customerAccessToken } from "@/lib/rewards/gateway";

export class ScanningServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ScanningServiceError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function developmentStaffRef(): string | null {
  const ref = process.env.EVENTS_DEV_EVENT_STAFF_REF?.trim();
  return ref && /^[A-Za-z0-9:_@.-]{3,200}$/.test(ref) ? ref : null;
}

/** Nobody is signed in, so there is no individual to check a grant for.
 *
 *  Distinct from a refusal on purpose: "sign in" and "you have no role at this
 *  event" are different facts and lead a person to different actions. */
export class ScanningSessionRequired extends Error {
  constructor(message = "Sign in to manage scanning for this event.") {
    super(message);
    this.name = "ScanningSessionRequired";
  }
}

export type ScanningMode = "session" | "development" | "off";

export function scanningMode(): ScanningMode {
  if (eventsApiBaseUrl() === null) return "off";
  // Compared EXACTLY, like the preview guard and every service-side flag.
  const mode = process.env.EVENTS_EVENT_STAFF_AUTH;
  if (mode === "session") return "session";
  if (mode === "development") return developmentStaffRef() ? "development" : "off";
  return "off";
}

export function scanningAvailable(): boolean {
  return scanningMode() !== "off";
}

/** What identifies this request to the Events service. The same shape as
 *  `customerHeaders()` and the administration client, deliberately. */
async function staffIdentity(): Promise<Record<string, string>> {
  const mode = scanningMode();
  if (mode === "off") {
    throw new ScanningServiceError(503, "scanning_unavailable",
      "Scanning is not configured on this preview.");
  }
  if (mode === "development") {
    return { "x-accqui-dev-staff-ref": developmentStaffRef() as string };
  }
  try {
    return { authorization: `Bearer ${await customerAccessToken()}` };
  } catch {
    throw new ScanningSessionRequired();
  }
}

async function parse(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ScanningServiceError(response.status, body.code ?? "error", body.message ?? "The scanning service refused.",
      body.details);
  }
  return body;
}

export async function staffCall<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const base = eventsApiBaseUrl();
  if (!base) throw new ScanningServiceError(503, "scanning_unavailable", "Scanning is not configured on this preview.");
  // Established BEFORE the request, so a session problem is reported as a
  // session problem rather than as a refusal from the service.
  const identity = await staffIdentity();
  const response = await fetch(`${base}/v1/event-staff/${path.replace(/^\//, "")}`, {
    method: init.method ?? "GET",
    headers: { ...identity, accept: "application/json",
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  return parse(response);
}

/** Device paths the phone may reach, and nothing else. */
const DEVICE_ROUTES: Record<string, "GET" | "POST"> = {
  device: "GET",
  pack: "GET",
  "pack-acknowledgements": "POST",
  admissions: "POST",
  surrender: "POST",
  "storage-loss": "POST",
};

export async function forwardDevice(path: string, method: string, authorization: string | null, body: string | null) {
  const base = eventsApiBaseUrl();
  if (!base || DEVICE_ROUTES[path] !== method) return null;
  return fetch(`${base}/v1/scanner/${path}`, {
    method,
    headers: { authorization: authorization ?? "", accept: "application/json",
      ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    body: method === "POST" ? body ?? "{}" : undefined,
    cache: "no-store",
  });
}
