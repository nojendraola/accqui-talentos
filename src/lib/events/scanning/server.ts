// Server-to-server calls for offline scanning: event staff management and the
// scanner device proxy.
//
// THE BROWSER NEVER REACHES THE SERVICE. Staff pages call it through server
// actions; the phone calls same-origin route handlers that forward a fixed
// allow-list of device paths. DEVELOPMENT ONLY: `eventsApiBaseUrl()` returns
// null unless the preview guard passes, and the guard refuses in production.
//
// The staff identity is a development value chosen by server configuration
// (EVENTS_DEV_EVENT_STAFF_REF), never by the page. The service labels it
// `development-unverified` and still requires a per-event grant for every
// action. There is no production event-staff identity yet.

import "server-only";
import { eventsApiBaseUrl } from "@/lib/events/catalogue";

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

export function scanningAvailable(): boolean {
  return eventsApiBaseUrl() !== null && developmentStaffRef() !== null;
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
  const ref = developmentStaffRef();
  if (!base || !ref) throw new ScanningServiceError(503, "scanning_unavailable", "Scanning is not configured on this preview.");
  const response = await fetch(`${base}/v1/event-staff/${path.replace(/^\//, "")}`, {
    method: init.method ?? "GET",
    headers: { "x-accqui-dev-staff-ref": ref, accept: "application/json",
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
