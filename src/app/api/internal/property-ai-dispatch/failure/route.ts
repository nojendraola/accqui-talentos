// POST /api/internal/property-ai-dispatch/failure — the dispatcher reports a
// delivery it definitively never made.
//
// ── ONLY ONE FAILURE CLASS IS ACCEPTED ─────────────────────────────────────
// `NEVER_SENT`. If the worker answered 202 the model may already have run and
// been billed, so the outcome is unknown and the run must NOT be requeued —
// that is the reaper's job, and it fails such runs as UNKNOWN precisely so
// nothing retries them. Accepting a broader vocabulary here would let a buggy
// dispatcher turn an ambiguous outcome into duplicate spend.

import { NextResponse, type NextRequest } from "next/server";
import { dispatchSecretMatches, reportDispatchFailure } from "@/lib/property/ai-dispatch-pull";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!dispatchSecretMatches(request.headers.get("x-accqui-dispatch-secret"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: { runId?: unknown; failureClass?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  if (typeof body.runId !== "string" || body.failureClass !== "NEVER_SENT") {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  const result = await reportDispatchFailure(body.runId, "NEVER_SENT");
  return NextResponse.json(result);
}
