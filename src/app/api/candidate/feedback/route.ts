// GET /api/candidate/feedback — the signed-in candidate's OWN sent feedback.
// Candidate-safe fields only; never internal summaries, scorecards, notes, risk
// flags or safety data. RLS additionally restricts rows to feedback_status='sent'
// owned by the caller — this route filters the same way defensively.

import { supabaseServer } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";

const CANDIDATE_SAFE_COLUMNS =
  "id, role_applied_for, thank_you_message, what_went_well, strengths, improvement_areas, role_specific_feedback, communication_feedback, suggested_next_steps, recommended_learning_areas, recommended_resources, future_fit_note, encouragement, sent_at";

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function GET(): Promise<Response> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Not authenticated." }, 401);

  const email = (user.email ?? "").toLowerCase();

  // Resolve this user's applications (by account or by the email they applied with).
  const { data: applicants } = await supabase
    .from("applicants")
    .select("id")
    .or(`user_id.eq.${user.id}${email ? `,email.eq.${email}` : ""}`);

  const ids = (applicants ?? []).map((a) => a.id);
  if (ids.length === 0) return json({ feedback: [] }, 200);

  // Read with the user's session so RLS enforces ownership + 'sent' status.
  const { data: reports, error } = await supabase
    .from("candidate_feedback_reports")
    .select(CANDIDATE_SAFE_COLUMNS)
    .in("applicant_id", ids)
    .eq("feedback_status", "sent")
    .order("sent_at", { ascending: false });
  if (error) {
    console.error("[candidate/feedback] read failed:", error);
    return json({ error: "Could not load your feedback." }, 500);
  }

  // Best-effort audit that the candidate viewed it (non-blocking).
  if ((reports ?? []).length > 0) {
    await logAudit({
      action: "feedback.viewed_by_candidate",
      entityType: "candidate_feedback_report",
      actorId: user.id,
      actorEmail: user.email ?? null,
      metadata: { count: reports?.length ?? 0 },
    });
  }

  return json({ feedback: reports ?? [] }, 200);
}
