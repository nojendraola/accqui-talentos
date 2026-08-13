// POST /api/internal/reap-ai-runs — recover AI runs the world forgot about.
//
// Called on a schedule by netlify/functions/reap-ai-runs.mjs with
// `Authorization: Bearer CRON_SECRET`. Auth and logic live here so they deploy
// with the app (mirrors reap-property-media / reap-review-photos).
//
// ── WHY THIS ROUTE HAD TO EXIST ────────────────────────────────────────────
// `reapStaleAiRuns` is the load-bearing half of the at-most-once spend
// guarantee — it is what stops a dispatched run whose outcome is unknown from
// ever being re-sent to Gemini. It was written, it was correct, and nothing
// called it. A safety net nobody hangs up is a comment.
//
// ── AND WHY IT IS NOT FLAG-GATED ───────────────────────────────────────────
// Deliberately no `PROPERTY_AI_ENABLED` check, unlike process-media-queue.
// Turning AI off is exactly when stale RUNNING rows most need reaping — a flag
// gate here would strand them for as long as the feature stayed off, which is
// the opposite of what a kill switch should leave behind. With no stale runs it
// is a no-op, so it is safe to schedule while AI is off.
//
// DARK DEPLOY: with CRON_SECRET unset this rejects every call (401) and the
// scheduled trigger no-ops.

import { createHash, timingSafeEqual } from "node:crypto";
import { logAudit } from "@/lib/audit";
import { reapStaleAiRuns } from "@/lib/property/ai-remote";

// node:crypto + the service-role client; keep this on the Node runtime.
export const runtime = "nodejs";

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.warn("[reap-ai-runs] CRON_SECRET is unset — rejecting call.");
    return json({ error: "Not authorised." }, 401);
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  if (!token || !secretsMatch(token, secret)) {
    return json({ error: "Not authorised." }, 401);
  }

  const { requeued, failedUnknown } = await reapStaleAiRuns();

  // A run failed as UNKNOWN is a spend-safety event: we could not establish
  // whether Gemini was billed. Counters only — no run ids, no provider text,
  // nothing that identifies a property or a person.
  if (requeued > 0 || failedUnknown > 0) {
    await logAudit({
      action: "property_ai_runs.reaped_stale_runs",
      entityType: "property_ai_runs",
      metadata: { requeued, failed_unknown: failedUnknown },
    });
  }

  return json({ requeued, failed_unknown: failedUnknown });
}
