// Same-origin proxy for the scanner phone. Development preview only.
//
//   GET/POST /api/events-scanner/device|pack|pack-acknowledgements|admissions|surrender|storage-loss
//       forwarded with the phone's own `Authorization: Scanner <id>.<secret>`;
//       the service authenticates the device. Nothing else is forwarded.
//
// There is deliberately NO staff action here. A phone is paired from the staff
// screen (a one-time pairing code), so a phone on a network never needs to
// reach anything that acts as event staff.

import type { NextRequest } from "next/server";
import { forwardDevice, scanningAvailable } from "@/lib/events/scanning/server";

const NO_STORE = { "cache-control": "no-store" };

function json(status: number, body: unknown) {
  return Response.json(body, { status, headers: NO_STORE });
}

async function handle(request: NextRequest, path: string[]) {
  if (!scanningAvailable()) return json(404, { code: "not_found", message: "Not found" });
  const [first, ...rest] = path;
  if (rest.length > 0) return json(404, { code: "not_found", message: "Not found" });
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
