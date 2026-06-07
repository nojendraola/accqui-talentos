// Server-only, best-effort audit logging. Wraps the existing `audit_logs`
// table (columns: action, entity_type, entity_id, actor_id, actor_email,
// before, after, context). Product-specific ids (applicant_id, interview_id)
// and any extra metadata are folded into the `context` jsonb so we don't need
// schema changes. NEVER throws — an audit failure must not break the action.
//
// Server-only: do not import from a "use client" module (uses the service role).

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/types";

export interface AuditInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  actorId?: string | null;
  actorEmail?: string | null;
  applicantId?: string | null;
  interviewId?: string | null;
  before?: Json | null;
  after?: Json | null;
  metadata?: Record<string, unknown> | null;
}

export async function logAudit(input: AuditInput): Promise<void> {
  try {
    const context: Record<string, unknown> = { ...(input.metadata ?? {}) };
    if (input.applicantId) context.applicant_id = input.applicantId;
    if (input.interviewId) context.interview_id = input.interviewId;

    const admin = supabaseAdmin();
    const { error } = await admin.from("audit_logs").insert({
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      actor_id: input.actorId ?? null,
      actor_email: input.actorEmail ?? null,
      before: input.before ?? null,
      after: input.after ?? null,
      context: (Object.keys(context).length ? context : null) as Json,
    });
    if (error) {
      console.error("[audit] insert failed:", error.message);
    }
  } catch (err) {
    console.error("[audit] unexpected error:", err);
  }
}
