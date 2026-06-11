// POST /api/ai-review — run the AI Review Engine for one applicant.
// Volume 5, System 1. Admin-only. The admin RunAiReviewButton POSTs here.
//
// Flow:
//   1. Validate body { applicantId }.
//   2. Authenticate the caller and verify admin/super_admin role.
//   3. If ANTHROPIC_API_KEY is absent -> 503 (AI not configured yet).
//   4. Load applicant + their answers (service role, after the role gate).
//   5. Score with reviewCandidate(); insert candidate_scores; advance status.
//   6. Audit-log and return { ok, scoreId }.

import { Anthropic } from "@anthropic-ai/sdk";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { reviewCandidate } from "@/lib/ai/review";

// This route talks to Anthropic + the service-role client; keep it on Node.
export const runtime = "nodejs";

type CandidateScoreInsert =
  Database["public"]["Tables"]["candidate_scores"]["Insert"];
type AuditLogInsert = Database["public"]["Tables"]["audit_logs"]["Insert"];
type ApplicantStatus = Database["public"]["Enums"]["application_status"];

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function POST(request: Request): Promise<Response> {
  // --- 1. Parse + validate body -------------------------------------------
  let applicantId: unknown;
  try {
    const body = (await request.json()) as { applicantId?: unknown };
    applicantId = body?.applicantId;
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }
  if (typeof applicantId !== "string" || applicantId.trim() === "") {
    return json({ error: "applicantId is required." }, 400);
  }

  // --- 2. Authenticate + verify admin role --------------------------------
  const s = await supabaseServer();
  const {
    data: { user },
  } = await s.auth.getUser();
  if (!user) {
    return json({ error: "Not authenticated." }, 401);
  }

  const { data: profile, error: profileError } = await s
    .from("profiles")
    .select("role, email")
    .eq("id", user.id)
    .single();

  if (profileError || !profile) {
    return json({ error: "Could not resolve your profile." }, 403);
  }
  if (profile.role !== "admin" && profile.role !== "super_admin") {
    return json({ error: "Admin access required." }, 403);
  }

  // --- 3. Graceful degradation when no API key is configured --------------
  if (!process.env.ANTHROPIC_API_KEY) {
    return json(
      { error: "AI review is not configured yet. Add ANTHROPIC_API_KEY." },
      503,
    );
  }

  // --- 4. Load applicant + answers (service role; role already verified) ---
  const admin = supabaseAdmin();

  // The live DB column is `role_interests text[]`. The generated types are
  // stale here (they still show the singular `role_interest`), so we select
  // the array column directly and narrow the row shape ourselves.
  const { data: applicantRow, error: applicantError } = await admin
    .from("applicants")
    .select("full_name, role_interests, status")
    .eq("id", applicantId)
    .single<{
      full_name: string;
      role_interests: string[] | null;
      status: ApplicantStatus;
    }>();

  if (applicantError || !applicantRow) {
    return json({ error: "Applicant not found." }, 404);
  }

  const { data: answerRows, error: answersError } = await admin
    .from("candidate_answers")
    .select("question_key, answer, step")
    .eq("applicant_id", applicantId)
    .order("step", { ascending: true });

  if (answersError) {
    return json({ error: "Could not load candidate answers." }, 500);
  }

  const answers = (answerRows ?? []).map((a) => ({
    question_key: a.question_key,
    answer: a.answer ?? "",
    step: a.step,
  }));

  // --- 5. Score with Claude ------------------------------------------------
  let review: Awaited<ReturnType<typeof reviewCandidate>>;
  try {
    review = await reviewCandidate({
      fullName: applicantRow.full_name,
      roleInterests: applicantRow.role_interests ?? [],
      answers,
    });
  } catch (err) {
    // Translate Anthropic / model failures into a friendly 502.
    const detail =
      err instanceof Anthropic.APIError
        ? `AI provider error (${err.status ?? "unknown"}).`
        : "The AI review could not be completed.";
    console.error("[ai-review] reviewCandidate failed:", err);
    return json({ error: `${detail} Please try again shortly.` }, 502);
  }

  const { result, model, promptTokens, completionTokens } = review;

  // Insert the score. Note: candidate_scores.total_score is a GENERATED column
  // in the DB — we insert ONLY the seven sub-scores and let Postgres compute
  // the total.
  const scoreInsert: CandidateScoreInsert = {
    applicant_id: applicantId,
    ownership: result.ownership,
    execution: result.execution,
    communication: result.communication,
    curiosity: result.curiosity,
    mission_alignment: result.mission_alignment,
    creativity: result.creativity,
    reliability: result.reliability,
    summary: result.summary,
    strengths: result.strengths,
    weaknesses: result.weaknesses,
    recommended_role: result.recommended_role,
    suggested_questions: result.suggested_questions,
    risks: result.risks,
    model,
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    // Explicit so a re-run reads as fresh (upsert keeps the original row's
    // created_at otherwise). Run history lives in audit_logs, not here.
    created_at: new Date().toISOString(),
  };

  // One score row per applicant: upsert against 0016's unique index. A
  // re-run replaces the previous score instead of inserting a duplicate
  // (duplicates broke the workspace's .maybeSingle() and skewed the
  // intelligence dashboard's averages).
  // ROLLBACK COUPLING: reverting this to insert requires dropping
  // candidate_scores_applicant_uniq in the same step, and vice versa.
  const { data: scoreRow, error: insertError } = await admin
    .from("candidate_scores")
    .upsert(scoreInsert, { onConflict: "applicant_id" })
    .select("id")
    .single();

  if (insertError || !scoreRow) {
    console.error("[ai-review] insert candidate_scores failed:", insertError);
    return json({ error: "Could not save the AI review." }, 500);
  }

  // Advance status to 'ai_reviewed' ONLY from 'new' — never downgrade a
  // status a human has already moved forward.
  if (applicantRow.status === "new") {
    const { error: statusError } = await admin
      .from("applicants")
      .update({ status: "ai_reviewed" satisfies ApplicantStatus })
      .eq("id", applicantId)
      // Guard against a race: only flip if it is still 'new'.
      .eq("status", "new");
    if (statusError) {
      // Non-fatal: the score is saved. Log and continue.
      console.error("[ai-review] status update failed:", statusError);
    }
  }

  // Audit trail.
  const audit: AuditLogInsert = {
    action: "applicant.ai_reviewed",
    entity_type: "applicant",
    entity_id: applicantId,
    actor_id: user.id,
    actor_email: profile.email,
    context: {
      score_id: scoreRow.id,
      model,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
    },
  };
  const { error: auditError } = await admin.from("audit_logs").insert(audit);
  if (auditError) {
    // Non-fatal: do not fail the request just because the audit row failed.
    console.error("[ai-review] audit log failed:", auditError);
  }

  return json({ ok: true, scoreId: scoreRow.id }, 200);
}
