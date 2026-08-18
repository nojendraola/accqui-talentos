// Tenancy Documents cleanup — INTERNAL, CRON_SECRET-authenticated.
//
// One endpoint runs all four bounded, idempotent passes (reaper, purge executor,
// blind quarantine sweep). Authenticated by the shared CRON_SECRET Bearer (NOT a
// renter capability); an unset secret returns 401 AND the Netlify trigger no-ops,
// so an unconfigured deploy erases nothing (dark deploy).

import { createHash, timingSafeEqual } from "node:crypto";

import { executePurges, reapStuckDocuments, sweepQuarantine } from "@/lib/property/document-cleanup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json({ error: "Not authorised." }, 401);
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !secretsMatch(token, secret)) return json({ error: "Not authorised." }, 401);

  const reaped = await reapStuckDocuments();
  const purged = await executePurges();
  const swept = await sweepQuarantine();

  return json({ reaped, purged, swept }, 200);
}
