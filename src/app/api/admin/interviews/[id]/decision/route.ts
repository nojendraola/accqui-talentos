// PATCH /api/admin/interviews/[id]/decision
// Record the post-interview decision: sets the interview outcome and advances
// the applicant's application status through the established updateApplicantStatus path.
// Admin-only. AI is advisory only — this is always a human action.

import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { updateApplicantStatus } from "@/app/admin/actions";
import type { Database } from "@/lib/supabase/types";

export const runtime = "nodejs";

type InterviewOutcome = Database["public"]["Enums"]["interview_outcome"];

// All supported decision values.
const DECISIONS = [
  "move_to_next_stage",
  "offer",
  "waitlist",
  "second_interview",
  "keep_warm",
  "not_selected",
  "reject",
] as const;

type Decision = (typeof DECISIONS)[number];

const Body = z.object({
  decision: z.enum(DECISIONS),
});

// Map each decision to the DB interview outcome + the applicant status to set.
function mapDecision(decision: Decision): {
  outcome: InterviewOutcome;
  status: string;
} {
  switch (decision) {
    case "offer":
      return { outcome: "passed", status: "offer" };
    case "move_to_next_stage":
      return { outcome: "passed", status: "interview_complete" };
    case "second_interview":
      return { outcome: "passed", status: "interview_complete" };
    case "keep_warm":
      return { outcome: "passed", status: "waitlisted" };
    case "waitlist":
      return { outcome: "failed", status: "waitlisted" };
    case "not_selected":
      return { outcome: "failed", status: "rejected" };
    case "reject":
      return { outcome: "failed", status: "rejected" };
  }
}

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
        error: `decision must be one of: ${DECISIONS.join(", ")}.`,
      },
      { status: 400 },
    );
  }

  const { decision } = parsed.data;
  const { outcome, status } = mapDecision(decision);

  // --- 3. Load the interview to get applicant_id ----------------------------
  const admin = supabaseAdmin();

  const { data: interview, error: interviewErr } = await admin
    .from("interviews")
    .select("id, applicant_id")
    .eq("id", id)
    .maybeSingle();

  if (interviewErr) {
    console.error("[decision] fetch interview failed:", interviewErr);
    return Response.json({ error: "Could not load the interview." }, { status: 500 });
  }
  if (!interview) {
    return Response.json({ error: "Interview not found." }, { status: 404 });
  }

  // --- 4. Set the interview outcome -----------------------------------------
  const { error: outcomeErr } = await admin
    .from("interviews")
    .update({ outcome })
    .eq("id", id);

  if (outcomeErr) {
    console.error("[decision] update outcome failed:", outcomeErr);
    return Response.json({ error: "Could not record the interview outcome." }, { status: 500 });
  }

  // --- 5. Advance applicant status via the established path -----------------
  // updateApplicantStatus re-verifies admin role, writes the status, creates
  // a notification if appropriate, and writes its own audit row.
  try {
    await updateApplicantStatus(interview.applicant_id, status);
  } catch (err) {
    // Non-fatal: the outcome is already saved. Log and surface a warning.
    console.error("[decision] updateApplicantStatus failed:", err);
    return Response.json(
      {
        error: `Interview outcome was recorded, but the applicant status could not be updated: ${err instanceof Error ? err.message : "unexpected error"}.`,
      },
      { status: 500 },
    );
  }

  // --- 6. Audit (best-effort) -----------------------------------------------
  await logAudit({
    action: "interview.decision_changed",
    entityType: "interview",
    entityId: id,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    interviewId: id,
    metadata: { decision, status, outcome },
  });

  return Response.json({ ok: true, status });
}
