// POST /api/admin/interviews/:id/generate-feedback
// Draft candidate-facing feedback for a NOT-SELECTED candidate. Admin-gated +
// consent-gated + env-gated. The output is a DRAFT (status 'generated'): it must
// be edited, safety-checked, super-admin-approved, and sent — never auto-sent.
// AI never decides anything here; the decision was already made by a human.

import { Anthropic } from "@anthropic-ai/sdk";
import { missingConfig } from "@/lib/ai/provider";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { authorizeAdmin } from "@/lib/admin/guards";
import { logAudit } from "@/lib/audit";
import { generateCandidateFeedback } from "@/lib/ai/candidate-feedback";

export const runtime = "nodejs";

type FeedbackInsert =
  Database["public"]["Tables"]["candidate_feedback_reports"]["Insert"];

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id: interviewId } = await params;

  const auth = await authorizeAdmin();
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  const notConfigured = missingConfig();
  if (notConfigured) {
    return json(
      { error: `Feedback generation is unavailable. ${notConfigured}` },
      503,
    );
  }

  const admin = supabaseAdmin();

  const { data: interview, error: interviewErr } = await admin
    .from("interviews")
    .select(
      "id, applicant_id, transcript_text, interviewer_notes, ai_summary, feedback_processing_consent, feedback_report_id",
    )
    .eq("id", interviewId)
    .maybeSingle();
  if (interviewErr) return json({ error: "Could not load the interview." }, 500);
  if (!interview) return json({ error: "Interview not found." }, 404);

  if (!interview.feedback_processing_consent) {
    return json(
      {
        error:
          "The candidate hasn't consented to feedback processing, so we can't generate feedback.",
      },
      403,
    );
  }

  const { data: applicant } = await admin
    .from("applicants")
    .select("full_name, role_interests, status")
    .eq("id", interview.applicant_id)
    .maybeSingle<{
      full_name: string;
      role_interests: string[] | null;
      status: Database["public"]["Enums"]["application_status"];
    }>();
  if (!applicant) return json({ error: "Applicant not found." }, 404);

  // Eligibility: feedback is only for candidates who were not selected.
  if (applicant.status !== "rejected") {
    return json(
      { error: "Set the decision to 'Not selected' or 'Reject' before generating feedback." },
      403,
    );
  }

  const transcript = interview.transcript_text ?? "";
  if (!transcript.trim() && !interview.interviewer_notes && !interview.ai_summary) {
    return json(
      { error: "Add a transcript or some interview notes before generating feedback." },
      400,
    );
  }

  const { data: answerRows } = await admin
    .from("candidate_answers")
    .select("question_key, answer, step")
    .eq("applicant_id", interview.applicant_id)
    .order("step", { ascending: true });
  const applicationAnswers = (answerRows ?? []).map((a) => ({
    question_key: a.question_key,
    answer: a.answer ?? "",
    step: a.step,
  }));

  const { data: scorecardRow } = await admin
    .from("interview_scorecards")
    .select(
      "communication_score, ownership_score, role_fit_score, problem_solving_score, mission_fit_score, reliability_score, overall_score",
    )
    .eq("interview_id", interviewId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const scorecard = scorecardRow
    ? [
        { label: "Communication", score: scorecardRow.communication_score },
        { label: "Ownership", score: scorecardRow.ownership_score },
        { label: "Role fit", score: scorecardRow.role_fit_score },
        { label: "Problem solving", score: scorecardRow.problem_solving_score },
        { label: "Mission fit", score: scorecardRow.mission_fit_score },
        { label: "Reliability", score: scorecardRow.reliability_score },
        { label: "Overall", score: scorecardRow.overall_score },
      ]
    : null;

  const roleAppliedFor = applicant.role_interests?.[0] ?? "";

  let gen: Awaited<ReturnType<typeof generateCandidateFeedback>>;
  try {
    gen = await generateCandidateFeedback({
      candidateName: applicant.full_name,
      roleAppliedFor,
      applicationAnswers,
      interviewTranscript: transcript,
      interviewerNotes: interview.interviewer_notes ?? undefined,
      scorecard,
      finalDecision: "not_selected",
      internalAiSummary: interview.ai_summary ?? undefined,
      includeScores: false,
    });
  } catch (err) {
    const detail =
      err instanceof Anthropic.APIError
        ? `AI provider error (${err.status ?? "unknown"}).`
        : "Feedback could not be generated.";
    console.error("[generate-feedback] failed:", err);
    return json({ error: `${detail} Please try again shortly.` }, 502);
  }

  const r = gen.result;
  const now = new Date().toISOString();

  // A fresh draft each time: regenerating resets the review/approval state.
  const fields: FeedbackInsert = {
    applicant_id: interview.applicant_id,
    interview_id: interviewId,
    role_applied_for: roleAppliedFor || null,
    feedback_status: "generated",
    feedback_summary: r.feedback_summary,
    thank_you_message: r.thank_you_message,
    what_went_well: r.what_went_well,
    strengths: r.strengths,
    improvement_areas: r.improvement_areas,
    role_specific_feedback: r.role_specific_feedback,
    communication_feedback: r.communication_feedback,
    suggested_next_steps: r.suggested_next_steps,
    recommended_learning_areas: r.recommended_learning_areas,
    recommended_resources: r.recommended_resources,
    future_fit_note: r.future_fit_note,
    encouragement: r.encouragement,
    email_version: r.email_version,
    generated_by_ai: true,
    generated_at: now,
    // Reset review state on (re)generation.
    safety_status: "not_checked",
    safety_issues: null,
    flagged_phrases: null,
    approved_by: null,
    approved_at: null,
    edited_by: null,
    edited_at: null,
  };

  let reportId = interview.feedback_report_id ?? null;
  if (reportId) {
    const { error: upErr } = await admin
      .from("candidate_feedback_reports")
      .update(fields)
      .eq("id", reportId);
    if (upErr) {
      console.error("[generate-feedback] update failed:", upErr);
      return json({ error: "Could not save the feedback draft." }, 500);
    }
  } else {
    const { data: inserted, error: insErr } = await admin
      .from("candidate_feedback_reports")
      .insert(fields)
      .select("id")
      .single();
    if (insErr || !inserted) {
      console.error("[generate-feedback] insert failed:", insErr);
      return json({ error: "Could not save the feedback draft." }, 500);
    }
    reportId = inserted.id;
  }

  await admin
    .from("interviews")
    .update({ feedback_generated: true, feedback_report_id: reportId })
    .eq("id", interviewId);

  await logAudit({
    action: "feedback.generated",
    entityType: "candidate_feedback_report",
    entityId: reportId,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    applicantId: interview.applicant_id,
    interviewId,
    metadata: {
      model: gen.model,
      prompt_tokens: gen.promptTokens,
      completion_tokens: gen.completionTokens,
    },
  });

  return json({ ok: true, feedbackReportId: reportId }, 200);
}
