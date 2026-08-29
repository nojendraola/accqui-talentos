// POST /api/internal/outbox-dispatch — drain due email_outbox rows.
//
// Called every 5 minutes by the Netlify scheduled function
// (netlify/functions/outbox-dispatch.mjs) with `Authorization: Bearer
// CRON_SECRET`. All logic lives here, not in the trigger, so it deploys with
// the app.
//
// Safety properties (the 500-application test):
//   nothing lost            — a row only leaves 'queued' via the CAS claim;
//                             a crash mid-send is undone by stuck-row
//                             recovery on a later run.
//   nothing duplicated      — the claim is a compare-and-set (see below);
//                             two overlapping runs can never both own a row.
//   nothing silently skipped — a paused template surfaces as status='failed'
//                             with an explicit error, never a quiet vanish.
//
// DARK DEPLOY: with OUTBOX_ENABLED unset (or anything but "true") this is a
// loud no-op — authenticated callers get 200 {enabled:false} so the cron log
// shows the system is alive but switched off.

import { createHash, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendByTemplateKey } from "@/lib/email/resend";
import { EMAIL_TEMPLATES, type EmailTemplateKey } from "@/lib/email/templates";
import type { Database } from "@/lib/supabase/types";

// Talks to Resend + the service-role client; keep it on Node (node:crypto).
export const runtime = "nodejs";

type OutboxRow = Database["public"]["Tables"]["email_outbox"]["Row"];
type OutboxUpdate = Database["public"]["Tables"]["email_outbox"]["Update"];

/** How many rows one run may claim. 25 sequential sends (each ≤ ~1s with the
 *  provider's single retry) keeps a run comfortably under a 10s budget; the
 *  5-minute cadence drains 300 rows an hour, plenty for a 500-batch day. */
const CLAIM_LIMIT = 25;

/** A row 'sending' for longer than this is presumed crashed and re-queued. */
const STUCK_AFTER_MINUTES = 15;

/** After this many failed attempts a row is permanently 'failed'. */
const MAX_ATTEMPTS = 3;

/** Retry backoff: next_attempt_at = now + 2^attempts * this. */
const BACKOFF_BASE_MINUTES = 5;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

/** Constant-time secret comparison. Hash both sides to fixed-length digests
 *  so timingSafeEqual never throws on length mismatch and the comparison
 *  leaks neither length nor content. */
function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function isTemplateKey(key: string): key is EmailTemplateKey {
  return key in EMAIL_TEMPLATES;
}

/** Outbox vars is jsonb and could in principle hold any JSON — only pass an
 *  object through to the renderer; anything else renders with no vars rather
 *  than crashing the whole run. */
function rowVars(row: OutboxRow): Record<string, unknown> {
  if (row.vars && typeof row.vars === "object" && !Array.isArray(row.vars)) {
    return row.vars as Record<string, unknown>;
  }
  return {};
}

/**
 * Best-effort bookkeeping update with retries. The one genuinely dangerous
 * window in this design: if a send succeeded but the status='sent' write
 * fails, stuck-row recovery would later re-queue the row and the recipient
 * could be emailed twice. We retry the write and, if it still fails, log a
 * CRITICAL line naming the row so a human can settle it before the
 * 15-minute recovery clock does.
 */
async function updateRow(
  db: ReturnType<typeof supabaseAdmin>,
  id: string,
  patch: OutboxUpdate,
): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { error } = await db.from("email_outbox").update(patch).eq("id", id);
    if (!error) return true;
    console.error(
      `[outbox-dispatch] bookkeeping update failed for row ${id} (attempt ${attempt + 1}): ${error.message}`,
    );
  }
  console.error(
    `[outbox-dispatch] CRITICAL: row ${id} could not be marked ${String(patch.status)} — ` +
      "if the intended status was 'sent', stuck-row recovery may re-queue it and double-send. " +
      "Settle this row by hand in email_outbox.",
  );
  return false;
}

export async function POST(request: Request): Promise<Response> {
  // ── Auth: Bearer CRON_SECRET, timing-safe ─────────────────────────────────
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    // No secret configured means nobody can be authenticated — reject loudly.
    console.warn("[outbox-dispatch] CRON_SECRET is unset — rejecting call.");
    return json({ error: "Not authorised." }, 401);
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ")
    ? header.slice("Bearer ".length)
    : "";
  if (!token || !secretsMatch(token, secret)) {
    return json({ error: "Not authorised." }, 401);
  }

  // ── Kill switch (dark deploy): loud no-op until the founder enables it ────
  if (process.env.OUTBOX_ENABLED !== "true") {
    console.log("[outbox-dispatch] OUTBOX_ENABLED is not 'true' — no-op.");
    return json({ enabled: false });
  }

  const db = supabaseAdmin();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  // ── Crash recovery ────────────────────────────────────────────────────────
  // The claim below stamps next_attempt_at with the claim time, so a row
  // still 'sending' with a stamp older than STUCK_AFTER_MINUTES means a run
  // died mid-send. Flip it back to 'queued' (attempts preserved — the crashed
  // attempt was already counted into nothing; the retry ladder still applies
  // on its next failure). A null stamp on a 'sending' row can only come from
  // manual fiddling; recover it too rather than leaving it stuck forever.
  const stuckCutoff = new Date(now - STUCK_AFTER_MINUTES * 60_000).toISOString();
  const { data: recoveredRows, error: recoverErr } = await db
    .from("email_outbox")
    .update({ status: "queued" })
    .eq("status", "sending")
    .or(`next_attempt_at.is.null,next_attempt_at.lt.${stuckCutoff}`)
    .select("id");
  if (recoverErr) {
    console.error("[outbox-dispatch] crash recovery failed:", recoverErr.message);
    return json({ error: `Crash recovery failed: ${recoverErr.message}` }, 500);
  }
  const recovered = (recoveredRows ?? []).length;
  if (recovered > 0) {
    console.warn(`[outbox-dispatch] recovered ${recovered} stuck 'sending' row(s).`);
  }

  // ── Pick candidates: due, queued, not waiting out a backoff ──────────────
  const { data: due, error: dueErr } = await db
    .from("email_outbox")
    .select("id")
    .eq("status", "queued")
    .lte("scheduled_for", nowIso)
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${nowIso}`)
    .order("scheduled_for", { ascending: true })
    .limit(CLAIM_LIMIT);
  if (dueErr) {
    console.error("[outbox-dispatch] due-row read failed:", dueErr.message);
    return json({ error: `Due-row read failed: ${dueErr.message}` }, 500);
  }
  if (!due || due.length === 0) {
    return json({ enabled: true, recovered, processed: 0, sent: 0, failed: 0, requeued: 0 });
  }

  // ── Claim via compare-and-set ─────────────────────────────────────────────
  // Two overlapping runs (e.g. a slow run still going when the next cron
  // fires) may SELECT overlapping candidate ids, but only one can claim each
  // row: this UPDATE re-asserts status='queued' (and the backoff window) in
  // its WHERE clause, and Postgres evaluates that atomically per row — under
  // READ COMMITTED a second updater blocks on the row lock, then re-checks
  // the predicate against the committed 'sending' version, matches nothing,
  // and gets the row back in NEITHER its update count NOR its .select()
  // payload. Whoever wins the row lock owns the row; the loser never sees
  // it. That single statement is the entire double-send guarantee.
  //
  // next_attempt_at doubles as the claim timestamp for crash recovery above.
  const { data: claimed, error: claimErr } = await db
    .from("email_outbox")
    .update({ status: "sending", next_attempt_at: nowIso })
    .in(
      "id",
      due.map((r) => r.id),
    )
    .eq("status", "queued")
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${nowIso}`)
    .select();
  if (claimErr) {
    console.error("[outbox-dispatch] claim failed:", claimErr.message);
    return json({ error: `Claim failed: ${claimErr.message}` }, 500);
  }

  const rows = (claimed ?? []) as OutboxRow[];
  let sent = 0;
  let failed = 0;
  let requeued = 0;

  // Sequential on purpose: ≤25 rows stays well inside the budget, and a calm
  // one-at-a-time drain avoids provider rate-limit bursts.
  for (const row of rows) {
    let outcome: "sent" | "failed" | "skipped";
    let failureDetail: string | null = null;

    if (!isTemplateKey(row.template_key)) {
      // A retry can never fix an unknown key — fail it permanently, loudly.
      outcome = "failed";
      failureDetail = `Unknown template key: ${row.template_key}`;
    } else {
      try {
        outcome = await sendByTemplateKey(row.template_key, row.to_email, rowVars(row), {
          entityType: row.entity_type ?? undefined,
          entityId: row.entity_id ?? undefined,
        });
      } catch (err) {
        // sendByTemplateKey is contracted not to throw, but a crash here must
        // count as a failed attempt, not kill the rest of the batch.
        outcome = "failed";
        failureDetail = err instanceof Error ? err.message : String(err);
      }
    }

    if (outcome === "sent") {
      await updateRow(db, row.id, {
        status: "sent",
        sent_at: new Date().toISOString(),
        error: null,
      });
      sent += 1;
    } else if (failureDetail?.startsWith("Unknown template key")) {
      await updateRow(db, row.id, {
        status: "failed",
        attempts: row.attempts + 1,
        error: failureDetail,
      });
      failed += 1;
    } else {
      // Retryable: a real send failure, OR a "skipped" (template paused via the
      // admin kill-switch, or sending unconfigured). A transient pause must NOT
      // permanently drop a queued batch — back off and retry, so un-pausing
      // resumes delivery. Only fail terminally once attempts are exhausted, so a
      // genuinely-permanent pause still surfaces as a visible failure rather
      // than re-queuing forever. (email_sends records which case each attempt was.)
      const attempts = row.attempts + 1;
      const errorMsg =
        outcome === "skipped"
          ? "template paused / send skipped — will retry (see email_sends)"
          : failureDetail ?? "Send failed (see email_sends for detail).";
      if (attempts >= MAX_ATTEMPTS) {
        await updateRow(db, row.id, {
          status: "failed",
          attempts,
          error: errorMsg,
        });
        failed += 1;
      } else {
        // Exponential backoff: 2^attempts * 5 min (10 min after the first
        // failure, 20 after the second), counted from now.
        const nextAttemptAt = new Date(
          Date.now() + 2 ** attempts * BACKOFF_BASE_MINUTES * 60_000,
        ).toISOString();
        await updateRow(db, row.id, {
          status: "queued",
          attempts,
          next_attempt_at: nextAttemptAt,
          error: errorMsg,
        });
        requeued += 1;
      }
    }
  }

  return json({
    enabled: true,
    recovered,
    processed: rows.length,
    sent,
    failed,
    requeued,
  });
}
