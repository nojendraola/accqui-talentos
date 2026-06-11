// POST /api/admin/feedback/:id/send — SUPER-ADMIN only.
// The final, deliberate human action. Only permitted once the feedback is
// APPROVED (which itself requires a passed safety check). Emails the candidate,
// drops an in-app notification, and records the send. Nothing here is automatic.

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database, Json } from "@/lib/supabase/types";
import { authorizeSuperAdmin } from "@/lib/admin/guards";
import { logAudit } from "@/lib/audit";
import { createNotification } from "@/lib/notifications";
import { sendCandidateInterviewFeedback } from "@/lib/email/resend";

export const runtime = "nodejs";

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

function asArray(value: Json | null): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string");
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
    .select(
      "id, applicant_id, interview_id, role_applied_for, feedback_status, safety_status, strengths, improvement_areas, suggested_next_steps",
    )
    .eq("id", id)
    .maybeSingle();
  if (!report) return json({ error: "Feedback report not found." }, 404);

  if (report.feedback_status === "sent") {
    return json({ error: "This feedback has already been sent." }, 409);
  }
  if (report.feedback_status !== "approved") {
    return json({ error: "Approve the feedback before sending it." }, 409);
  }
  if (report.safety_status !== "passed") {
    return json({ error: "The safety check must pass before sending." }, 409);
  }

  const { data: applicant } = await admin
    .from("applicants")
    .select("full_name, email")
    .eq("id", report.applicant_id)
    .maybeSingle();
  if (!applicant?.email) return json({ error: "Candidate email not found." }, 404);

  const base = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "";
  const portalUrl = `${base}/portal/feedback`;

  // Send the email. A provider error throws (502, not marked sent). A PAUSED
  // template resolves "skipped" — previously that path was indistinguishable
  // from success, so the report was marked sent while the candidate received
  // nothing. Now it's an honest 409.
  try {
    const outcome = await sendCandidateInterviewFeedback(
      applicant.email,
      applicant.full_name,
      report.role_applied_for ?? "",
      {
        strengths: asArray(report.strengths),
        improvementAreas: asArray(report.improvement_areas),
        suggestedNextSteps: asArray(report.suggested_next_steps),
        portalUrl,
      },
      { entityType: "applicant", entityId: report.applicant_id },
    );
    if (outcome === "skipped") {
      return json(
        {
          error:
            "The candidate-feedback email template is paused in Email templates — re-enable it, then send again. Nothing was sent and the report is NOT marked sent.",
        },
        409,
      );
    }
  } catch (err) {
    console.error("[feedback send] email failed:", err);
    return json(
      { error: "Couldn't send the email just now. Please try again shortly." },
      502,
    );
  }

  const update: Database["public"]["Tables"]["candidate_feedback_reports"]["Update"] = {
    feedback_status: "sent",
    sent_by: auth.ctx.userId,
    sent_at: new Date().toISOString(),
  };
  const { error } = await admin
    .from("candidate_feedback_reports")
    .update(update)
    .eq("id", id);
  if (error) {
    console.error("[feedback send] mark-sent failed:", error);
    return json({ error: "The email sent, but we couldn't record it. Please check." }, 500);
  }

  await admin
    .from("interviews")
    .update({ feedback_sent: true })
    .eq("id", report.interview_id);

  // In-app notification (best-effort) to the candidate's account, if they have one.
  const { data: profile } = await admin
    .from("profiles")
    .select("id")
    .eq("email", applicant.email.toLowerCase())
    .maybeSingle();
  if (profile) {
    await createNotification(profile.id, {
      kind: "feedback",
      title: "Your interview feedback is ready",
      body: "We've shared some feedback from your interview. You can read it in your portal.",
      url: "/portal/feedback",
    });
  }

  await logAudit({
    action: "feedback.sent",
    entityType: "candidate_feedback_report",
    entityId: id,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    applicantId: report.applicant_id,
    interviewId: report.interview_id,
  });

  return json({ ok: true }, 200);
}
