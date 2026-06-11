// Server-only email outbox (Sprint 8B). Bulk sends are never fired inline —
// they are queued as email_outbox rows and drained by the dispatcher route
// (/api/internal/outbox-dispatch, triggered every 5 minutes by a Netlify
// scheduled function). Queueing instead of looping over the provider gives
// three things the success test demands:
//
//   nothing lost       — a batch is ONE atomic insert; either every recipient
//                        is queued or none are (no half-queued batches),
//   nothing duplicated — the dispatcher claims rows with a compare-and-set,
//   an undo window     — rows are scheduled delayMinutes into the future, so
//                        cancelBatch can pull a batch back before the first
//                        dispatcher run picks it up.
//
// email_outbox has RLS enabled with NO policies (service-role only, the same
// posture as audit_logs) — every access here goes through supabaseAdmin().
// Server-only: never import from a "use client" module.

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/types";

/** Default undo window: how far into the future queued rows are scheduled. */
const DEFAULT_DELAY_MINUTES = 15;

export interface OutboxRecipient {
  to: string;
  vars: Record<string, unknown>;
  entityType?: string;
  entityId?: string;
}

export interface EnqueueBatchArgs {
  templateKey: string;
  recipients: OutboxRecipient[];
  /** Acting admin's user id, or null for system-initiated batches. */
  createdBy: string | null;
  /** Minutes before the batch becomes due (the undo window). Default 15. */
  delayMinutes?: number;
}

/**
 * Queue one email per recipient under a single fresh batch id.
 *
 * The insert is a single statement, so a batch is all-or-nothing: a failure
 * throws and queues NOBODY (the caller surfaces it), never a partial batch
 * that would make "who was emailed?" unanswerable. scheduled_for = now +
 * delayMinutes; the dispatcher only claims rows whose scheduled_for has
 * passed, which is what makes cancelBatch a real undo within the window.
 */
export async function enqueueBatch(args: {
  templateKey: string;
  recipients: Array<{
    to: string;
    vars: Record<string, unknown>;
    entityType?: string;
    entityId?: string;
  }>;
  createdBy: string | null;
  delayMinutes?: number;
}): Promise<{ batchId: string; count: number }> {
  const batchId = crypto.randomUUID();
  const delayMinutes = args.delayMinutes ?? DEFAULT_DELAY_MINUTES;
  const scheduledFor = new Date(
    Date.now() + delayMinutes * 60_000,
  ).toISOString();

  // An empty audience is a legitimate outcome (e.g. nobody on the selection
  // had an email address) — mint the batch id anyway so callers always get a
  // consistent shape, but write nothing.
  if (args.recipients.length === 0) {
    return { batchId, count: 0 };
  }

  const db = supabaseAdmin();
  const rows = args.recipients.map((r) => ({
    template_key: args.templateKey,
    to_email: r.to,
    vars: r.vars as Json,
    status: "queued",
    batch_id: batchId,
    entity_type: r.entityType ?? null,
    entity_id: r.entityId ?? null,
    scheduled_for: scheduledFor,
    created_by: args.createdBy,
  }));

  const { data, error } = await db
    .from("email_outbox")
    .insert(rows)
    .select("id");
  if (error) {
    throw new Error(`Could not queue the email batch: ${error.message}`);
  }

  return { batchId, count: (data ?? []).length };
}

/**
 * Cancel every still-queued row in a batch. Returns how many were cancelled.
 *
 * Deliberately flips ONLY status='queued' rows: a row the dispatcher has
 * already claimed ('sending') or finished ('sent'/'failed') keeps its true
 * state — cancelling must never rewrite history into "this was not sent"
 * when it was. Callers should compare the returned count with the queued
 * count and tell the admin honestly when some emails had already gone.
 */
export async function cancelBatch(batchId: string): Promise<number> {
  if (!batchId || typeof batchId !== "string") {
    throw new Error("Bad batch id.");
  }
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("email_outbox")
    .update({ status: "cancelled" })
    .eq("batch_id", batchId)
    .eq("status", "queued")
    .select("id");
  if (error) {
    throw new Error(`Could not cancel the email batch: ${error.message}`);
  }
  return (data ?? []).length;
}
