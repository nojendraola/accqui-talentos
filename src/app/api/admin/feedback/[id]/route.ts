// PATCH /api/admin/feedback/:id — save admin edits to a feedback draft.
// Admin-gated. Editing resets the safety + approval state: the edited text must
// be safety-checked again, and re-approved by a super-admin, before it can be sent.

import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { authorizeAdmin } from "@/lib/admin/guards";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";

type FeedbackUpdate =
  Database["public"]["Tables"]["candidate_feedback_reports"]["Update"];

const strArray = z.array(z.string().max(2000)).max(40);

const BodySchema = z.object({
  feedback_summary: z.string().max(8000).optional(),
  thank_you_message: z.string().max(8000).optional(),
  what_went_well: strArray.optional(),
  strengths: strArray.optional(),
  improvement_areas: strArray.optional(),
  role_specific_feedback: z.string().max(8000).optional(),
  communication_feedback: z.string().max(8000).optional(),
  suggested_next_steps: strArray.optional(),
  recommended_learning_areas: strArray.optional(),
  recommended_resources: strArray.optional(),
  future_fit_note: z.string().max(8000).optional(),
  encouragement: z.string().max(8000).optional(),
  email_version: z.string().max(20000).optional(),
  /** Allow the editor to archive a draft. */
  archive: z.boolean().optional(),
});

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  const auth = await authorizeAdmin();
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return json({ error: "Invalid feedback fields." }, 400);

  const admin = supabaseAdmin();

  const { data: report } = await admin
    .from("candidate_feedback_reports")
    .select("id, applicant_id, interview_id, feedback_status")
    .eq("id", id)
    .maybeSingle();
  if (!report) return json({ error: "Feedback report not found." }, 404);
  if (report.feedback_status === "sent") {
    return json({ error: "This feedback has already been sent and can't be edited." }, 409);
  }

  const { archive, ...sections } = parsed.data;
  const now = new Date().toISOString();

  const update: FeedbackUpdate = {
    ...sections,
    edited_by: auth.ctx.userId,
    edited_at: now,
    feedback_status: archive ? "archived" : "edited",
    // Any edit invalidates a prior safety pass + approval.
    safety_status: "not_checked",
    safety_issues: null,
    flagged_phrases: null,
    approved_by: null,
    approved_at: null,
  };

  const { error } = await admin
    .from("candidate_feedback_reports")
    .update(update)
    .eq("id", id);
  if (error) {
    console.error("[feedback PATCH] update failed:", error);
    return json({ error: "Could not save your edits." }, 500);
  }

  await logAudit({
    action: archive ? "feedback.archived" : "feedback.edited",
    entityType: "candidate_feedback_report",
    entityId: id,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    applicantId: report.applicant_id,
    interviewId: report.interview_id,
    metadata: { archived: Boolean(archive) },
  });

  return json({ ok: true }, 200);
}
