// POST /api/admin/interviews/[id]/generate-summary
// Generate an AI-powered internal summary for an interview transcript.
// INTERNAL ONLY — the summary is advisory and never shown to the candidate.
// Admin-only. Requires a configured model provider (see src/lib/ai/provider).

import { Anthropic } from "@anthropic-ai/sdk";
import { missingConfig } from "@/lib/ai/provider";
import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { summariseInterview } from "@/lib/ai/interview-summary";

export const runtime = "nodejs";

// Body is expected to be {} (empty object) but we accept any valid JSON object.
const Body = z.object({}).passthrough();

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  // --- 1. Auth gate ----------------------------------------------------------
  const auth = await authorizeAdmin();
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });

  // --- 2. Parse body (optional — tolerates empty body) ----------------------
  try {
    const raw = await req.text();
    if (raw.trim()) {
      const jsonParsed = Body.safeParse(JSON.parse(raw));
      if (!jsonParsed.success) {
        return Response.json({ error: "Invalid request body." }, { status: 400 });
      }
    }
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  // --- 3. Env gate — graceful degradation when no API key ------------------
  const notConfigured = missingConfig();
  if (notConfigured) {
    return Response.json(
      { error: `AI summary is unavailable. ${notConfigured}` },
      { status: 503 },
    );
  }

  // --- 4. Load the interview -------------------------------------------------
  const admin = supabaseAdmin();

  const { data: interview, error: interviewErr } = await admin
    .from("interviews")
    .select("transcript_text, applicant_id, interviewer_notes")
    .eq("id", id)
    .maybeSingle();

  if (interviewErr) {
    console.error("[generate-summary] fetch interview failed:", interviewErr);
    return Response.json({ error: "Could not load the interview." }, { status: 500 });
  }
  if (!interview) {
    return Response.json({ error: "Interview not found." }, { status: 404 });
  }

  // Transcript is required before generating a summary.
  if (!interview.transcript_text || interview.transcript_text.trim().length === 0) {
    return Response.json(
      { error: "Add a transcript before generating a summary." },
      { status: 400 },
    );
  }

  // --- 5. Load the applicant -------------------------------------------------
  const { data: applicant, error: applicantErr } = await admin
    .from("applicants")
    .select("full_name, role_interests")
    .eq("id", interview.applicant_id)
    .maybeSingle();

  if (applicantErr) {
    console.error("[generate-summary] fetch applicant failed:", applicantErr);
    return Response.json({ error: "Could not load the applicant record." }, { status: 500 });
  }
  if (!applicant) {
    return Response.json({ error: "Applicant not found." }, { status: 404 });
  }

  // --- 6. Load candidate answers --------------------------------------------
  const { data: answerRows, error: answersErr } = await admin
    .from("candidate_answers")
    .select("question_key, answer, step")
    .eq("applicant_id", interview.applicant_id)
    .order("step", { ascending: true });

  if (answersErr) {
    console.error("[generate-summary] fetch answers failed:", answersErr);
    return Response.json({ error: "Could not load candidate answers." }, { status: 500 });
  }

  const applicationAnswers = (answerRows ?? []).map((a) => ({
    question_key: a.question_key,
    answer: a.answer ?? "",
    step: a.step,
  }));

  // --- 7. Load the latest scorecard for this interview (optional) -----------
  const { data: scorecardRow, error: scorecardErr } = await admin
    .from("interview_scorecards")
    .select(
      "communication_score, ownership_score, role_fit_score, problem_solving_score, mission_fit_score, reliability_score, overall_score",
    )
    .eq("interview_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (scorecardErr) {
    // Non-fatal — proceed without the scorecard.
    console.warn("[generate-summary] fetch scorecard failed (non-fatal):", scorecardErr);
  }

  // Build the optional scorecard input in the format summariseInterview expects.
  const scorecardInput =
    scorecardRow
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

  // --- 8. Run the AI summary -----------------------------------------------
  let summaryOutput: Awaited<ReturnType<typeof summariseInterview>>;
  try {
    summaryOutput = await summariseInterview({
      candidateName: applicant.full_name,
      roleAppliedFor: applicant.role_interests?.[0] ?? "",
      transcript: interview.transcript_text,
      applicationAnswers,
      interviewerNotes: interview.interviewer_notes ?? undefined,
      scorecard: scorecardInput,
    });
  } catch (err) {
    const detail =
      err instanceof Anthropic.APIError
        ? `AI provider error (${err.status ?? "unknown"}).`
        : "The AI summary could not be completed.";
    console.error("[generate-summary] summariseInterview failed:", err);
    return Response.json({ error: `${detail} Please try again shortly.` }, { status: 502 });
  }

  const { result, model, promptTokens, completionTokens } = summaryOutput;

  // --- 9. Persist the summary -----------------------------------------------
  const { error: updateErr } = await admin
    .from("interviews")
    .update({
      ai_summary: result.summary,
      ai_strengths: result.strengths,
      ai_weaknesses: result.weaknesses,
      ai_risk_flags: result.risk_flags,
      ai_recommended_next_step: result.recommended_next_step,
      ai_suggested_follow_up_questions: result.suggested_follow_up_questions,
      ai_interview_score: result.score,
      reviewed_by: auth.ctx.userId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (updateErr) {
    console.error("[generate-summary] update interview failed:", updateErr);
    return Response.json({ error: "Could not save the AI summary." }, { status: 500 });
  }

  // --- 10. Audit (best-effort) ----------------------------------------------
  await logAudit({
    action: "interview.ai_summary_generated",
    entityType: "interview",
    entityId: id,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    interviewId: id,
    metadata: { model, prompt_tokens: promptTokens, completion_tokens: completionTokens },
  });

  return Response.json({ ok: true });
}
