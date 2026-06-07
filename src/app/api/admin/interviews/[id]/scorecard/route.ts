// PATCH /api/admin/interviews/[id]/scorecard
// Upsert an interview scorecard (create or update the latest row).
// Admin-only.

import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";

// Scores are integers 0..10, nullable (omitting means "no change" on update).
const scoreField = z.number().int().min(0).max(10).nullable().optional();

const Body = z.object({
  communication_score: scoreField,
  ownership_score: scoreField,
  role_fit_score: scoreField,
  problem_solving_score: scoreField,
  mission_fit_score: scoreField,
  reliability_score: scoreField,
  overall_score: scoreField,
  recommendation: z.string().optional(),
  notes: z.string().optional(),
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
      { error: "Invalid scorecard data. Scores must be integers between 0 and 10." },
      { status: 400 },
    );
  }

  const fields = parsed.data;

  // --- 3. Load the interview to get applicant_id ----------------------------
  const admin = supabaseAdmin();

  const { data: interview, error: interviewErr } = await admin
    .from("interviews")
    .select("id, applicant_id")
    .eq("id", id)
    .maybeSingle();

  if (interviewErr) {
    console.error("[scorecard] fetch interview failed:", interviewErr);
    return Response.json({ error: "Could not load the interview." }, { status: 500 });
  }
  if (!interview) {
    return Response.json({ error: "Interview not found." }, { status: 404 });
  }

  // --- 4. Find existing scorecard row (most recent) -------------------------
  const { data: existing, error: existingErr } = await admin
    .from("interview_scorecards")
    .select("id")
    .eq("interview_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingErr) {
    console.error("[scorecard] fetch existing scorecard failed:", existingErr);
    return Response.json({ error: "Could not check for an existing scorecard." }, { status: 500 });
  }

  let scorecardId: string;

  if (existing) {
    // --- 5a. UPDATE existing row ------------------------------------------
    const { error: updateErr } = await admin
      .from("interview_scorecards")
      .update({
        ...fields,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id);

    if (updateErr) {
      console.error("[scorecard] update failed:", updateErr);
      return Response.json({ error: "Could not update the scorecard." }, { status: 500 });
    }

    scorecardId = existing.id;
  } else {
    // --- 5b. INSERT new row -----------------------------------------------
    const { data: inserted, error: insertErr } = await admin
      .from("interview_scorecards")
      .insert({
        interview_id: id,
        applicant_id: interview.applicant_id,
        created_by: auth.ctx.userId,
        ...fields,
      })
      .select("id")
      .single();

    if (insertErr || !inserted) {
      console.error("[scorecard] insert failed:", insertErr);
      return Response.json({ error: "Could not create the scorecard." }, { status: 500 });
    }

    scorecardId = inserted.id;
  }

  // --- 6. Audit (best-effort) -----------------------------------------------
  await logAudit({
    action: "interview.scorecard_saved",
    entityType: "interview_scorecard",
    entityId: scorecardId,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    interviewId: id,
    metadata: { scorecardId, interviewId: id, upserted: existing ? "updated" : "inserted" },
  });

  return Response.json({ ok: true, scorecardId });
}
