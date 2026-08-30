// PATCH /api/admin/interviews/[id]/decision
// Record the post-interview decision: sets the interview outcome and advances
// the applicant's application status through the established updateApplicantStatus path.
// Admin-only. AI is advisory only — this is always a human action.

import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin/guards";
import { logAudit } from "@/lib/audit";
import { INTERVIEW_DECISIONS } from "@/modules/talent/interviews/domain/decision";
import { recordInterviewDecision } from "@/modules/talent/interviews/application/record-interview-decision";
import { createSupabaseInterviewDecisionRepository } from "@/modules/talent/interviews/infrastructure/supabase-interview-decision-repository";
import { updateApplicantStatusForAdmin } from "@/modules/talent/applications/application/update-applicant-status";
import { createApplicantStatusDependencies } from "@/modules/talent/applications/infrastructure/applicant-status-dependencies";
import { revalidateApplicantStatus } from "@/modules/talent/applications/presentation/revalidate-applicant-status";

export const runtime = "nodejs";

const Body = z.object({
  decision: z.enum(INTERVIEW_DECISIONS),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  // --- 1. Auth gate ----------------------------------------------------------
  const auth = await authorizeAdmin();
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });

  // --- 2. Parse + validate body ---------------------------------------------
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = Body.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      {
        error: `decision must be one of: ${INTERVIEW_DECISIONS.join(", ")}.`,
      },
      { status: 400 },
    );
  }

  const result = await recordInterviewDecision(
    {
      interviewId: id,
      decision: parsed.data.decision,
      actor: { userId: auth.ctx.userId, email: auth.ctx.email },
    },
    {
      repository: createSupabaseInterviewDecisionRepository(),
      updateApplicantStatus: async (applicantId, status) => {
        await updateApplicantStatusForAdmin(
          { applicantId, status, actor: auth.ctx },
          createApplicantStatusDependencies(),
        );
        revalidateApplicantStatus(applicantId);
      },
      audit: logAudit,
    },
  );

  if (result.ok) {
    return Response.json({ ok: true, status: result.status });
  }

  switch (result.reason) {
    case "INTERVIEW_LOAD_FAILED":
      console.error("[decision] fetch interview failed:", result.error);
      return Response.json(
        { error: "Could not load the interview." },
        { status: 500 },
      );
    case "INTERVIEW_NOT_FOUND":
      return Response.json({ error: "Interview not found." }, { status: 404 });
    case "OUTCOME_UPDATE_FAILED":
      console.error("[decision] update outcome failed:", result.error);
      return Response.json(
        { error: "Could not record the interview outcome." },
        { status: 500 },
      );
    case "APPLICANT_STATUS_UPDATE_FAILED":
      console.error("[decision] updateApplicantStatus failed:", result.error);
      return Response.json(
        {
          error: `Interview outcome was recorded, but the applicant status could not be updated: ${result.error instanceof Error ? result.error.message : "unexpected error"}.`,
        },
        { status: 500 },
      );
  }
}
