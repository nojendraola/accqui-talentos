// POST /api/internal/property-ai-callback — the AI worker reports back.
//
// ── AUTHORISATION IS A PER-RUN CAPABILITY, NOT A SHARED SECRET ─────────────
// Deliberately NOT CRON_SECRET. That is one value for the whole system; a leak
// would be total. This token is minted at dispatch, 256 bits, and commits
// exactly one run. Only its SHA-256 is stored and it is compared in constant
// time, so the table leaking yields nothing usable. It expires with the job.
//
// ── AND A VALID TOKEN STILL BUYS VERY LITTLE ──────────────────────────────
// The holder cannot name arbitrary evidence: `m1` resolves only against the
// mapping frozen for THIS run at dispatch. It cannot bypass the safety layer,
// the taxonomy or the observation cap — all of which run again here, from
// scratch. The worker running our own image is provenance, not authority.
//
// ── ENUMERATION ───────────────────────────────────────────────────────────
// An unknown run and a wrong token return the SAME 401. Any difference would
// make this endpoint an oracle for which run ids exist.

import { NextResponse, type NextRequest } from "next/server";
import { completeAiRunFromCallback } from "@/lib/property/ai-remote";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const token = request.headers.get("x-accqui-ai-callback-token");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const result = await completeAiRunFromCallback(token, body);

  if (!result.ok) {
    // Terse on purpose. The worker learns whether to retry; an attacker learns
    // nothing about run state.
    return NextResponse.json({ error: result.reason }, { status: result.status });
  }

  return NextResponse.json({
    ok: true,
    runId: result.runId,
    observations: result.observations,
    replayed: result.replayed,
  });
}
