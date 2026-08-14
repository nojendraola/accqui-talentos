// AI Review Engine pipeline (Volume 5, System 1).
//
// Extracted from POST /api/ai-review so the same pipeline can run from two
// triggers:
//   - 'manual' — the admin RunAiReviewButton via /api/ai-review. The
//     auth/role gate and the 503 env gate live in the ROUTE, not here.
//   - 'auto'   — scheduled after a successful public submission in
//     src/app/join/apply/actions.ts, gated there by AUTO_AI_ENABLED ===
//     "true" plus ANTHROPIC_API_KEY presence.
//
// This module trusts its caller's authorisation. It uses the service-role
// client throughout, so callers MUST gate access before invoking it.
//
// Failure semantics: returns { ok: false, error } rather than throwing for
// every anticipated failure (missing applicant, provider error, save error).
// Status only advances AFTER the score row is saved, so any failure leaves
// an applicant submitted moments ago in status 'new' — visibly unreviewed in
// admin, where the manual button is the retry.

import { Anthropic } from "@anthropic-ai/sdk";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { reviewCandidate } from "@/lib/ai/review";
import { isTalentAiConfigured } from "@/lib/ai/provider";

type CandidateScoreInsert =
  Database["public"]["Tables"]["candidate_scores"]["Insert"];
type AuditLogInsert = Database["public"]["Tables"]["audit_logs"]["Insert"];
type ApplicantStatus = Database["public"]["Enums"]["application_status"];

export interface RunAiReviewResult {
  ok: boolean;
  scoreId?: string;
  error?: string;
}

/** Actor recorded on the audit row. The manual route passes the admin who
 *  clicked the button; the auto trigger omits it (system action — the audit
 *  row's actor fields stay null, context.trigger says 'auto'). */
export interface AiReviewActor {
  id: string;
  email: string | null;
}

// Stable error messages. The route maps these back to the HTTP statuses the
// pre-refactor route returned — keep them in lockstep with
// httpStatusForAiReviewError below.
// Provider-neutral by design: this exact value is switched on below to pick an
// HTTP status, so it must stay stable, which means it must not name a
// vendor-specific variable that may not be the one in use. The route surfaces
// the specific missing variable via `missingConfig()`.
const ERR_NOT_CONFIGURED = "AI review is not configured yet.";
const ERR_NOT_FOUND = "Applicant not found.";
const ERR_ANSWERS_LOAD = "Could not load candidate answers.";
const ERR_SAVE = "Could not save the AI review.";

/** Map a runAiReview error message to the HTTP status the /api/ai-review
 *  route returned before the pipeline was extracted. Unknown messages are
 *  provider/model failures -> 502 (matches the old catch-around-
 *  reviewCandidate behaviour). */
export function httpStatusForAiReviewError(error: string | undefined): number {
  switch (error) {
    case ERR_NOT_CONFIGURED:
      return 503;
    case ERR_NOT_FOUND:
      return 404;
    case ERR_ANSWERS_LOAD:
    case ERR_SAVE:
      return 500;
    default:
      return 502;
  }
}

/**
 * Run the AI Review Engine for one applicant.
 *
 * Loads applicant + answers (service role), scores with reviewCandidate(),
 * UPSERTs candidate_scores, advances status new -> ai_reviewed, and writes
 * the applicant.ai_reviewed audit row.
 */
export async function runAiReview(
  applicantId: string,
  trigger: "manual" | "auto",
  actor?: AiReviewActor,
): Promise<RunAiReviewResult> {
  // Defensive config gate. The route 503s before calling and the auto trigger
  // checks first, but a misconfigured caller must never reach a provider SDK
  // with no credential.
  if (!isTalentAiConfigured()) {
    return { ok: false, error: ERR_NOT_CONFIGURED };
  }

  // --- Load applicant + answers (service role; caller gated access) -------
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
    return { ok: false, error: ERR_NOT_FOUND };
  }

  const { data: answerRows, error: answersError } = await admin
    .from("candidate_answers")
    .select("question_key, answer, step")
    .eq("applicant_id", applicantId)
    .order("step", { ascending: true });

  if (answersError) {
    return { ok: false, error: ERR_ANSWERS_LOAD };
  }

  const answers = (answerRows ?? []).map((a) => ({
    question_key: a.question_key,
    answer: a.answer ?? "",
    step: a.step,
  }));

  // --- Score with Claude ----------------------------------------------------
  let review: Awaited<ReturnType<typeof reviewCandidate>>;
  try {
    review = await reviewCandidate({
      fullName: applicantRow.full_name,
      roleInterests: applicantRow.role_interests ?? [],
      answers,
    });
  } catch (err) {
    // Translate Anthropic / model failures into a friendly message (the
    // route returns it as a 502).
    const detail =
      err instanceof Anthropic.APIError
        ? `AI provider error (${err.status ?? "unknown"}).`
        : "The AI review could not be completed.";
    console.error("[ai-review] reviewCandidate failed:", err);
    return { ok: false, error: `${detail} Please try again shortly.` };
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
    return { ok: false, error: ERR_SAVE };
  }

  // Advance status to 'ai_reviewed' ONLY from 'new' — never downgrade a
  // status a human has already moved forward.
  let statusAfter: ApplicantStatus = applicantRow.status;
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
    } else {
      statusAfter = "ai_reviewed";
    }
  }

  // Audit trail. Same row as the pre-refactor route, plus context.trigger
  // and the before/after status (house pattern: { status } in the dedicated
  // before/after jsonb columns).
  const audit: AuditLogInsert = {
    action: "applicant.ai_reviewed",
    entity_type: "applicant",
    entity_id: applicantId,
    actor_id: actor?.id ?? null,
    actor_email: actor?.email ?? null,
    before: { status: applicantRow.status },
    after: { status: statusAfter },
    context: {
      score_id: scoreRow.id,
      model,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      trigger,
    },
  };
  const { error: auditError } = await admin.from("audit_logs").insert(audit);
  if (auditError) {
    // Non-fatal: do not fail the run just because the audit row failed.
    console.error("[ai-review] audit log failed:", auditError);
  }

  return { ok: true, scoreId: scoreRow.id };
}
