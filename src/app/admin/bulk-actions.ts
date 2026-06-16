"use server";

// Bulk decision server actions (Sprint 8B). An admin selects up to 100
// applications and marks them rejected or kept warm (waitlisted) in one act.
//
// Founder decisions remain founder decisions:
//   - ONLY reject / keep-warm exist here. There is deliberately no bulk
//     accept, offer, or interview kind — those authorisations are explicit,
//     one applicant at a time.
//   - The status update is a per-row compare-and-set that refuses to touch
//     anyone already 'accepted' or 'rejected', so a stale selection can never
//     bulk-overwrite a terminal or accepted state. Skips are counted and
//     surfaced, never silent.
//   - Decision emails are queued through the email outbox with a 15-minute
//     undo window (cancelBulkBatch). Cancelling the emails does NOT revert
//     the statuses — the decision stands; only the messages are pulled back.
//
// Every action: requireAdmin guard, per-applicant audit row, revalidatePath.

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { enqueueBatch, cancelBatch } from "@/lib/email/outbox";

const MAX_BULK_IDS = 100;
const UNDO_WINDOW_MINUTES = 15;

export type BulkDecisionKind = "rejected" | "keep_warm";

// The ONLY two bulk decisions that exist. Adding accept/offer/interview here
// would turn an authorisation into a checkbox — do not.
const KIND_CONFIG: Record<
  BulkDecisionKind,
  { status: "rejected" | "waitlisted"; templateKey: string; pastTense: string }
> = {
  rejected: {
    status: "rejected",
    templateKey: "application-not-selected",
    pastTense: "rejected",
  },
  keep_warm: {
    status: "waitlisted",
    templateKey: "application-waitlisted",
    pastTense: "waitlisted",
  },
};

export interface BulkDecideResult {
  ok: boolean;
  message: string;
  /** Applicants whose status actually changed. */
  updated: number;
  /** Skipped by the compare-and-set: already accepted or rejected. */
  skippedTerminal: number;
  /** Selected ids that no longer exist (counted separately, never hidden). */
  notFound: number;
  /** Per-row update errors (DB-level). Anything > 0 means ok=false. */
  failedUpdates: number;
  /** Outbox batch id for the queued decision emails, or null if none queued. */
  batchId: string | null;
  /** How many decision emails were queued (updated applicants WITH an email). */
  queuedEmails: number;
  /** When the undo window closes, or null if no emails were queued. */
  undoUntilIso: string | null;
}

function emptyResult(message: string): BulkDecideResult {
  return {
    ok: false,
    message,
    updated: 0,
    skippedTerminal: 0,
    notFound: 0,
    failedUpdates: 0,
    batchId: null,
    queuedEmails: 0,
    undoUntilIso: null,
  };
}

export async function bulkDecide(
  applicantIds: string[],
  kind: "rejected" | "keep_warm",
): Promise<BulkDecideResult> {
  const ctx = await requireAdmin();

  // Runtime re-check of the kind — server actions are independently callable
  // endpoints, and the union type does not survive the wire.
  const config = KIND_CONFIG[kind];
  if (!config) {
    return emptyResult("Unknown bulk decision. Only reject and keep-warm exist.");
  }

  const ids = Array.from(
    new Set(
      (Array.isArray(applicantIds) ? applicantIds : []).filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      ),
    ),
  );
  if (ids.length === 0) {
    return emptyResult("Nothing selected.");
  }
  // Hard cap, refused loudly rather than silently truncated — a truncated
  // bulk decision is exactly the "nothing silently skipped" failure mode.
  if (ids.length > MAX_BULK_IDS) {
    return emptyResult(
      `Bulk decisions are capped at ${MAX_BULK_IDS} applicants at a time, and ${ids.length} were selected. Split the selection and run it again.`,
    );
  }

  // Dark-deploy guard: with the outbox switched off, decision emails would
  // queue and never send — applicants would be rejected without ever being
  // told. Refuse the whole operation rather than half-do it.
  if (process.env.OUTBOX_ENABLED !== "true") {
    return emptyResult(
      "Bulk decisions are switched off (OUTBOX_ENABLED is not set). Nothing was changed.",
    );
  }

  const db = supabaseAdmin();

  // Pre-read the selection so we can audit before-states and tell "not found"
  // apart from "skipped because terminal".
  const { data: currentRows, error: readErr } = await db
    .from("applicants")
    .select("id, full_name, email, status")
    .in("id", ids);
  if (readErr) {
    console.error("[bulk] applicant read failed:", readErr.message);
    return emptyResult("Couldn't read the selected applicants. Nothing was changed.");
  }
  const currentById = new Map((currentRows ?? []).map((r) => [r.id, r]));

  // One operation id groups every audit row of this bulk act; the email
  // batch id (minted by enqueueBatch below) is linked to it in a final
  // 'email.batch.queue' audit row.
  const operationId = crypto.randomUUID();

  let updated = 0;
  let skippedTerminal = 0;
  let failedUpdates = 0;
  let notFound = 0;
  const updatedApplicants: Array<{
    id: string;
    fullName: string;
    email: string | null;
  }> = [];

  for (const id of ids) {
    const before = currentById.get(id);
    if (!before) {
      notFound += 1;
      continue;
    }

    // Compare-and-set: the terminal-state check rides in the UPDATE's WHERE
    // clause, so even if the status changed between our read and this write,
    // an accepted or rejected applicant is never bulk-overwritten. Zero rows
    // back means the CAS refused — count it as a skip, never pretend.
    // Also a no-op guard: an applicant already in the target status is
    // skipped, so re-running a bulk action can never queue a duplicate
    // decision email.
    const { data: updatedRows, error: updateErr } = await db
      .from("applicants")
      .update({ status: config.status })
      .eq("id", id)
      .neq("status", "accepted")
      .neq("status", "rejected")
      .neq("status", config.status)
      .select("id, full_name, email");
    if (updateErr) {
      console.error(`[bulk] status update failed for ${id}:`, updateErr.message);
      failedUpdates += 1;
      continue;
    }
    if (!updatedRows || updatedRows.length === 0) {
      skippedTerminal += 1;
      continue;
    }

    const row = updatedRows[0];
    updated += 1;
    updatedApplicants.push({
      id: row.id,
      fullName: row.full_name,
      email: row.email ? row.email.trim() : null,
    });

    await logAudit({
      action: "applicant.status.bulk",
      entityType: "applicant",
      entityId: id,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      before: { status: before.status },
      after: { status: config.status },
      metadata: { kind, batch: operationId },
    });
  }

  // ── Queue the decision emails (one batch, 15-minute undo window) ─────────
  // Only applicants whose status actually changed AND who have an email.
  // Computed BEFORE enqueueing so the deadline we show is never later than
  // the real scheduled_for.
  const undoUntilIso = new Date(
    Date.now() + UNDO_WINDOW_MINUTES * 60_000,
  ).toISOString();

  const recipients = updatedApplicants
    .filter((a): a is typeof a & { email: string } => Boolean(a.email))
    .map((a) => ({
      to: a.email,
      vars: { fullName: a.fullName },
      entityType: "applicant",
      entityId: a.id,
    }));
  const noEmailCount = updatedApplicants.length - recipients.length;

  let batchId: string | null = null;
  let queuedEmails = 0;
  let enqueueError: string | null = null;
  if (recipients.length > 0) {
    try {
      const res = await enqueueBatch({
        templateKey: config.templateKey,
        recipients,
        createdBy: ctx.userId,
        delayMinutes: UNDO_WINDOW_MINUTES,
      });
      batchId = res.batchId;
      queuedEmails = res.count;
      await logAudit({
        action: "email.batch.queue",
        entityType: "email_batch",
        entityId: batchId,
        actorId: ctx.userId,
        actorEmail: ctx.email,
        metadata: {
          kind,
          batch: operationId,
          template_key: config.templateKey,
          queued: queuedEmails,
          delay_minutes: UNDO_WINDOW_MINUTES,
        },
      });
    } catch (err) {
      // Statuses are already changed — never pretend otherwise. Surface that
      // the emails could not be queued so the admin can send them by hand.
      console.error("[bulk] enqueueBatch failed:", err);
      enqueueError =
        "The status changes went through, but the decision emails could NOT be queued. Email these applicants by hand or retry from their profiles.";
    }
  }

  revalidatePath("/admin");
  revalidatePath("/admin/applications");
  for (const a of updatedApplicants) {
    revalidatePath(`/admin/applications/${a.id}`);
  }

  // ── Honest summary ────────────────────────────────────────────────────────
  const parts: string[] = [];
  parts.push(
    `${updated} ${updated === 1 ? "applicant" : "applicants"} marked ${config.pastTense}.`,
  );
  if (queuedEmails > 0) {
    parts.push(
      `${queuedEmails} ${queuedEmails === 1 ? "email" : "emails"} queued, sending in ${UNDO_WINDOW_MINUTES} minutes.`,
    );
  }
  if (noEmailCount > 0) {
    parts.push(
      `${noEmailCount} ${noEmailCount === 1 ? "has" : "have"} no email address, so status changed only.`,
    );
  }
  if (skippedTerminal > 0) {
    parts.push(
      `${skippedTerminal} skipped (already accepted or rejected; bulk actions never overwrite those).`,
    );
  }
  if (notFound > 0) {
    parts.push(`${notFound} no longer exist and were skipped.`);
  }
  if (failedUpdates > 0) {
    parts.push(
      `${failedUpdates} ${failedUpdates === 1 ? "update" : "updates"} FAILED. Those statuses are unchanged. Check and retry.`,
    );
  }
  if (enqueueError) {
    parts.push(enqueueError);
  }

  return {
    ok: failedUpdates === 0 && !enqueueError,
    message: parts.join(" "),
    updated,
    skippedTerminal,
    notFound,
    failedUpdates,
    batchId,
    queuedEmails,
    undoUntilIso: batchId ? undoUntilIso : null,
  };
}

// ─── Undo: cancel the queued decision emails ─────────────────────────────────

export interface CancelBulkResult {
  ok: boolean;
  message: string;
  /** How many queued emails were actually cancelled. */
  cancelled: number;
}

/** Cancel the still-queued emails of a bulk decision batch. Statuses are NOT
 *  reverted — the decision stands; this only pulls back the messages that
 *  have not yet been picked up by the dispatcher. */
export async function cancelBulkBatch(
  batchId: string,
): Promise<CancelBulkResult> {
  const ctx = await requireAdmin();
  if (!batchId || typeof batchId !== "string") {
    return { ok: false, message: "Bad batch id.", cancelled: 0 };
  }

  let cancelled = 0;
  try {
    cancelled = await cancelBatch(batchId);
  } catch (err) {
    console.error("[bulk] cancelBatch failed:", err);
    return {
      ok: false,
      message:
        "Couldn't cancel the batch. The emails may still send. Try again now; the undo window is finite.",
      cancelled: 0,
    };
  }

  await logAudit({
    action: "email.batch.cancel",
    entityType: "email_batch",
    entityId: batchId,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: { cancelled },
  });

  revalidatePath("/admin/applications");

  return {
    ok: true,
    message:
      cancelled === 0
        ? "No queued emails were left to cancel. They may already have been sent or were cancelled earlier."
        : `Cancelled ${cancelled} queued ${cancelled === 1 ? "email" : "emails"}. Statuses stay changed; only the emails were cancelled.`,
    cancelled,
  };
}
