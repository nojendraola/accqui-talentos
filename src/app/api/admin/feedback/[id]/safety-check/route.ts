// POST /api/admin/feedback/:id/safety-check
// Runs the two-layer safety validator over the candidate-facing text. A report
// can only be APPROVED once safety_status is 'passed'. Without an AI key the
// deterministic layer alone can only reach 'needs_review', never 'passed'.

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database, Json } from "@/lib/supabase/types";
import { authorizeAdmin } from "@/lib/admin/guards";
import { logAudit } from "@/lib/audit";
import { validateCandidateFeedback } from "@/lib/ai/feedback-safety";

export const runtime = "nodejs";

type FeedbackRow = Database["public"]["Tables"]["candidate_feedback_reports"]["Row"];

// Only the candidate-facing text columns the validator reads. Selecting these
// explicitly (rather than "*") keeps the wide, sensitive report row's other
// columns off the wire — the codebase's stated rule.
type FeedbackTextRow = Pick<
  FeedbackRow,
  | "feedback_summary"
  | "thank_you_message"
  | "what_went_well"
  | "strengths"
  | "improvement_areas"
  | "role_specific_feedback"
  | "communication_feedback"
  | "suggested_next_steps"
  | "recommended_learning_areas"
  | "recommended_resources"
  | "future_fit_note"
  | "encouragement"
  | "email_version"
>;

const FEEDBACK_TEXT_COLUMNS =
  "feedback_summary, thank_you_message, what_went_well, strengths, improvement_areas, role_specific_feedback, communication_feedback, suggested_next_steps, recommended_learning_areas, recommended_resources, future_fit_note, encouragement, email_version, applicant_id, interview_id";

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

function asLines(value: Json | null): string {
  if (!Array.isArray(value)) return "";
  return value.filter((v): v is string => typeof v === "string").join("\n");
}

// Build the exact text the candidate would read, so the validator sees it all.
function composeCandidateText(r: FeedbackTextRow): string {
  return [
    r.feedback_summary,
    r.thank_you_message,
    asLines(r.what_went_well),
    asLines(r.strengths),
    asLines(r.improvement_areas),
    r.role_specific_feedback,
    r.communication_feedback,
    asLines(r.suggested_next_steps),
    asLines(r.recommended_learning_areas),
    asLines(r.recommended_resources),
    r.future_fit_note,
    r.encouragement,
    r.email_version,
  ]
    .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    .join("\n\n");
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  const auth = await authorizeAdmin();
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  const admin = supabaseAdmin();

  const { data: report } = await admin
    .from("candidate_feedback_reports")
    .select(FEEDBACK_TEXT_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (!report) return json({ error: "Feedback report not found." }, 404);

  const text = composeCandidateText(report);

  // Validator can throw if the AI classifier upstream fails unexpectedly.
  // We surface a clean 502 rather than letting Next's generic 500 swallow it.
  let result: Awaited<ReturnType<typeof validateCandidateFeedback>>;
  try {
    result = await validateCandidateFeedback(text);
  } catch (err) {
    console.error("[safety-check] validator threw:", err);
    return json(
      { error: "The safety validator couldn't run. Please try again, or check the AI provider." },
      502,
    );
  }

  const safety_status: Database["public"]["Tables"]["candidate_feedback_reports"]["Row"]["safety_status"] =
    !result.safe ? "failed" : result.aiChecked ? "passed" : "needs_review";

  const { error } = await admin
    .from("candidate_feedback_reports")
    .update({
      safety_status,
      safety_issues: result.issues as Json,
      flagged_phrases: result.flagged_phrases as Json,
    })
    .eq("id", id);
  if (error) {
    console.error("[safety-check] update failed:", error);
    return json({ error: "Could not save the safety result." }, 500);
  }

  await logAudit({
    action: "feedback.safety_checked",
    entityType: "candidate_feedback_report",
    entityId: id,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    applicantId: report.applicant_id,
    interviewId: report.interview_id,
    metadata: { safety_status, ai_checked: result.aiChecked, issue_count: result.issues.length },
  });

  if (safety_status === "failed") {
    await logAudit({
      action: "feedback.blocked_by_safety",
      entityType: "candidate_feedback_report",
      entityId: id,
      actorId: auth.ctx.userId,
      actorEmail: auth.ctx.email,
      applicantId: report.applicant_id,
      interviewId: report.interview_id,
      metadata: { flagged: result.flagged_phrases },
    });
  }

  return json(
    {
      ok: true,
      safety_status,
      issues: result.issues,
      flagged_phrases: result.flagged_phrases,
      suggested_rewrites: result.suggested_rewrites,
    },
    200,
  );
}
