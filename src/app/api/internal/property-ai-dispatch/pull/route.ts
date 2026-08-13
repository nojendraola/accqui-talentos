// POST /api/internal/property-ai-dispatch/pull — the Google dispatcher asks for work.
//
// ── AUTHENTICATION IS A DEDICATED CAPABILITY ───────────────────────────────
// `AI_DISPATCH_PULL_SECRET`, compared in constant time. Deliberately not
// CRON_SECRET and not the Supabase service role: a leak here lets someone drain
// the AI queue into a worker they control, which is bad — but it does not let
// them read evidence, forge a callback, or touch the database.
//
// ── AND THE RESPONSE IS NARROW ─────────────────────────────────────────────
// Worker envelopes only. No address, postcode, coordinates, name, email or
// tenancy detail crosses this boundary, because the dispatcher is a courier and
// a courier needs none of it.

import { NextResponse, type NextRequest } from "next/server";
import {
  dispatchSecretMatches,
  pullDispatchableRuns,
  MAX_PULL_BATCH,
} from "@/lib/property/ai-dispatch-pull";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!dispatchSecretMatches(request.headers.get("x-accqui-dispatch-secret"))) {
    // Terse and identical for a missing, wrong or unconfigured secret.
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let limit = MAX_PULL_BATCH;
  try {
    const body = (await request.json()) as { limit?: unknown };
    if (typeof body.limit === "number") limit = body.limit;
  } catch {
    // No body is fine — the default batch applies.
  }

  const { envelopes } = await pullDispatchableRuns(limit);
  return NextResponse.json({ envelopes });
}
