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

import { sendByTemplateKey, type SendableEmailTemplateKey, type TemplateSendOutcome } from "@/lib/email/resend";
import { EMAIL_TEMPLATES } from "@/lib/email/templates";
import { REWARDS_PROMOTIONAL_TEMPLATE_KEY } from "@/lib/email/rewards-promotional-template";
import { authorizeCronRequest } from "@/lib/internal/cron-auth";
import { checkMarketingDispatch } from "@/lib/messaging/marketing-dispatch";
import { assertProductSurfaceConfiguration } from "@/lib/product-surface";
import { platformCloudSqlExecutor } from "@/lib/platform/cloud-sql";
import { CloudSqlMessagingRepository } from "@/lib/messaging/cloud-sql";
import {
  messagingRepository,
  resolveMessagingStore,
  type ClaimedOutboxRow,
  type MessagingRepository,
  type OutboxPatch,
} from "@/lib/messaging";

// Talks to Resend + the service-role client; keep it on Node (node:crypto).
export const runtime = "nodejs";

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

function isTemplateKey(key: string): key is SendableEmailTemplateKey {
  return key === REWARDS_PROMOTIONAL_TEMPLATE_KEY || Object.hasOwn(EMAIL_TEMPLATES, key);
}

/** Outbox vars is jsonb and could in principle hold any JSON — only pass an
 *  object through to the renderer; anything else renders with no vars rather
 *  than crashing the whole run. */
function rowVars(row: ClaimedOutboxRow): Record<string, unknown> {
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
  repository: MessagingRepository,
  id: string,
  patch: OutboxPatch,
): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await repository.updateOutbox(id, patch);
      return true;
    } catch (error) {
      console.error(
        `[outbox-dispatch] bookkeeping update failed for row ${id} (attempt ${attempt + 1}): ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }
  console.error(
    `[outbox-dispatch] CRITICAL: row ${id} could not be marked ${String(patch.status)} — ` +
      "Stuck-row recovery may re-queue it: sent rows risk duplicate mail; refused rows risk revival after renewed permission. " +
      "Settle this row by hand in email_outbox.",
  );
  return false;
}

export async function POST(request: Request): Promise<Response> {
  // ── Auth: Bearer CRON_SECRET, timing-safe ─────────────────────────────────
  if (!(await authorizeCronRequest(request))) {
    return json({ error: "Not authorised." }, 401);
  }

  // ── Kill switch (dark deploy): loud no-op until the founder enables it ────
  if (process.env.OUTBOX_ENABLED !== "true") {
    console.log("[outbox-dispatch] OUTBOX_ENABLED is not 'true' — no-op.");
    return json({ enabled: false });
  }

  // Dispatcher-only authority: never let an enabled Rewards job fall back to
  // legacy rows. Validate once before constructing either store, then reuse the
  // same repository for recovery, claims and every bookkeeping retry.
  let rewardsStore = false;
  try {
    const surface = assertProductSurfaceConfiguration(process.env);
    const invalidSurface = [process.env.ACCQUI_PRODUCT_SURFACE, process.env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE]
      .some(value => value?.trim() && !["main", "careers", "rewards"].includes(value.trim().toLowerCase()));
    if (invalidSurface) throw new Error("Invalid product surface.");
    if (surface === "rewards") {
      if (resolveMessagingStore(process.env) !== "cloud-sql") throw new Error("Invalid Rewards messaging store.");
      rewardsStore = true;
    }
  } catch {
    return Response.json({ error: "Outbox configuration unavailable." }, {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
  }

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
  let claim: Awaited<ReturnType<ReturnType<typeof messagingRepository>["claimDue"]>>;
  let repository: MessagingRepository;
  try {
    repository = rewardsStore
      ? new CloudSqlMessagingRepository(platformCloudSqlExecutor())
      : messagingRepository();
    claim = await repository.claimDue({
      now: nowIso,
      stuckBefore: stuckCutoff,
      limit: CLAIM_LIMIT,
    });
  } catch (error) {
    console.error("[outbox-dispatch] recovery/claim failed", {
      code: error instanceof Error ? error.name : "unknown",
    });
    return json({ error: "Outbox recovery or claim failed." }, 500);
  }
  const { recovered, rows } = claim;
  if (recovered > 0) {
    console.warn(`[outbox-dispatch] recovered ${recovered} stuck 'sending' row(s).`);
  }

  if (rows.length === 0) {
    return json({ enabled: true, recovered, processed: 0, sent: 0, failed: 0, requeued: 0 });
  }
  let sent = 0;
  let failed = 0;
  let requeued = 0;
  let terminalSettlementFailures = 0;

  // Sequential on purpose: ≤25 rows stays well inside the budget, and a calm
  // one-at-a-time drain avoids provider rate-limit bursts.
  for (const row of rows) {
    let outcome: TemplateSendOutcome;
    let failureDetail: string | null = null;

    if (!isTemplateKey(row.templateKey)) {
      // A retry can never fix an unknown key — fail it permanently, loudly.
      outcome = "failed";
      failureDetail = `Unknown template key: ${row.templateKey}`;
    } else {
      try {
        // An authority outage is a policy refusal, not a provider retry.
        const decision = await checkMarketingDispatch(row).catch(() => ({ allowed: false as const, code: "marketing_configuration_unavailable" as const }));
        if (!decision.allowed) {
          // A denied/unknown grant is NOT a provider failure or a sent row.
          // Never automatically resurrect it after later permission changes.
          if (!await updateRow(repository, row.id, { status: "failed", error: decision.code, nextAttemptAt: null })) terminalSettlementFailures += 1;
          failed += 1;
          continue;
        }
        outcome = await sendByTemplateKey(row.templateKey, row.toEmail, rowVars(row), {
          entityType: row.entityType ?? undefined,
          entityId: row.entityId ?? undefined,
          ...(row.templateKey === REWARDS_PROMOTIONAL_TEMPLATE_KEY ? { idempotencyKey: `rewards-campaign-outbox-${row.id}` } : {}),
        });
      } catch (err) {
        // sendByTemplateKey is contracted not to throw, but a crash here must
        // count as a failed attempt, not kill the rest of the batch.
        outcome = "failed";
        failureDetail = err instanceof Error ? err.message : String(err);
      }
    }

    if (typeof outcome === "object" && outcome.outcome === "refused") {
      if (!await updateRow(repository, row.id, { status: "failed", error: outcome.code, nextAttemptAt: null })) terminalSettlementFailures += 1;
      failed += 1;
    } else if (outcome === "sent") {
      await updateRow(repository, row.id, {
        status: "sent",
        sentAt: new Date().toISOString(),
        error: null,
      });
      sent += 1;
    } else if (outcome === "skipped") {
      // The template is paused (admin kill-switch) or sending is
      // unconfigured. Either way nothing was delivered — that must surface
      // as a failure the admin can see, never vanish as a phantom success.
      // The matching email_sends row records precisely which case it was.
      await updateRow(repository, row.id, { status: "failed", error: "template paused" });
      failed += 1;
    } else if (failureDetail?.startsWith("Unknown template key")) {
      await updateRow(repository, row.id, {
        status: "failed",
        attempts: row.attempts + 1,
        error: failureDetail,
      });
      failed += 1;
    } else {
      const attempts = row.attempts + 1;
      const errorMsg = failureDetail ?? "Send failed (see email_sends for detail).";
      if (attempts >= MAX_ATTEMPTS) {
        await updateRow(repository, row.id, {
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
        await updateRow(repository, row.id, {
          status: "queued",
          attempts,
          nextAttemptAt,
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
    ...(terminalSettlementFailures ? { terminalSettlementFailures } : {}),
  }, terminalSettlementFailures ? 500 : 200);
}
