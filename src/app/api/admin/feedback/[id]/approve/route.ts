// POST /api/admin/feedback/:id/approve — SUPER-ADMIN only.
// Approval is the human sign-off before a candidate can ever be emailed. It is
// only permitted once the safety check has PASSED. (Founder / Super Admin only,
// per the product rule that a human always approves before anything is sent.)

import { supabaseAdmin } from "@/lib/supabase/admin";
import { authorizeSuperAdmin } from "@/lib/admin/guards";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  const auth = await authorizeSuperAdmin();
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  const admin = supabaseAdmin();

  const { data: report } = await admin
    .from("candidate_feedback_reports")
    .select("id, applicant_id, interview_id, feedback_status, safety_status")
    .eq("id", id)
    .maybeSingle();
  if (!report) return json({ error: "Feedback report not found." }, 404);

  if (report.feedback_status === "sent") {
    return json({ error: "This feedback has already been sent." }, 409);
  }
  if (report.safety_status !== "passed") {
    return json(
      { error: "Run a safety check that passes before approving this feedback." },
      409,
    );
  }

  const { error } = await admin
    .from("candidate_feedback_reports")
    .update({
      feedback_status: "approved",
      approved_by: auth.ctx.userId,
      approved_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) {
    console.error("[feedback approve] update failed:", error);
    return json({ error: "Could not approve the feedback." }, 500);
  }

  await logAudit({
    action: "feedback.approved",
    entityType: "candidate_feedback_report",
    entityId: id,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    applicantId: report.applicant_id,
    interviewId: report.interview_id,
  });

  return json({ ok: true }, 200);
}
