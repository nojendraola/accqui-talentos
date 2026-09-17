// Same-origin proxy for the scanner phone. Development preview only.
//
//   GET/POST /api/events-scanner/device|pack|pack-acknowledgements|admissions|surrender
//       forwarded with the phone's own `Authorization: Scanner <id>.<secret>`;
//       the service authenticates the device. Nothing else is forwarded.
//   GET  /api/events-scanner/staff-events       events the dev staff member may scan
//   POST /api/events-scanner/register           register THIS phone for an event
//       acts as the development staff identity (server configuration) and
//       needs a per-event grant; returns the device secret ONCE.

import type { NextRequest } from "next/server";
import { forwardDevice, scanningAvailable, staffCall, ScanningServiceError } from "@/lib/events/scanning/server";

const NO_STORE = { "cache-control": "no-store" };

function json(status: number, body: unknown) {
  return Response.json(body, { status, headers: NO_STORE });
}

async function handle(request: NextRequest, path: string[]) {
  if (!scanningAvailable()) return json(404, { code: "not_found", message: "Not found" });
  const [first, ...rest] = path;
  if (rest.length > 0) return json(404, { code: "not_found", message: "Not found" });
  try {
    if (first === "staff-events" && request.method === "GET") {
      return json(200, await staffCall("events"));
    }
    if (first === "register" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const eventId = typeof body.eventId === "string" ? body.eventId : "";
      if (!/^[0-9a-f-]{36}$/i.test(eventId)) return json(422, { code: "invalid_request", message: "eventId is required" });
      return json(201, await staffCall(`events/${eventId}/devices`, { method: "POST", body: { label: body.label } }));
    }
  } catch (error) {
    if (error instanceof ScanningServiceError) return json(error.status, { code: error.code, message: error.message });
    return json(502, { code: "unavailable", message: "The scanning service could not be reached." });
  }
  const body = request.method === "POST" ? await request.text() : null;
  try {
    const upstream = await forwardDevice(first, request.method, request.headers.get("authorization"), body);
    if (!upstream) return json(404, { code: "not_found", message: "Not found" });
    return new Response(await upstream.text(), { status: upstream.status,
      headers: { ...NO_STORE, "content-type": "application/json; charset=utf-8" } });
  } catch {
    return json(502, { code: "unavailable", message: "The scanning service could not be reached." });
  }
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handle(request, (await ctx.params).path);
}

export async function POST(request: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handle(request, (await ctx.params).path);
}
