// POST /api/admin/interviews/[id]/save-transcript
// Save a manually-pasted transcript to an interview record.
// Admin-only. Validates body, updates interviews row, emits audit log.

import { z } from "zod";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";

const Body = z.object({
  transcript: z.string().min(1).max(100_000),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  // --- 1. Auth gate ----------------------------------------------------------
  const auth = await authorizeAdmin();
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });

  // --- 2. Parse + validate body ---------------------------------------------
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "transcript must be a non-empty string of up to 100,000 characters." },
      { status: 400 },
    );
  }

  const { transcript } = parsed.data;
  const wordCount = transcript.trim().split(/\s+/).filter(Boolean).length;

  // --- 3. Verify interview exists -------------------------------------------
  const admin = supabaseAdmin();
  const { data: interview, error: fetchErr } = await admin
    .from("interviews")
    .select("id")
    .eq("id", id)
    .maybeSingle();

  if (fetchErr) {
    console.error("[save-transcript] fetch interview failed:", fetchErr);
    return Response.json({ error: "Could not load the interview." }, { status: 500 });
  }
  if (!interview) {
    return Response.json({ error: "Interview not found." }, { status: 404 });
  }

  // --- 4. Update interviews row ---------------------------------------------
  const { error: updateErr } = await admin
    .from("interviews")
    .update({
      transcript_text: transcript,
      transcript_source: "manual_paste",
    })
    .eq("id", id);

  if (updateErr) {
    console.error("[save-transcript] update failed:", updateErr);
    return Response.json({ error: "Could not save the transcript." }, { status: 500 });
  }

  // --- 5. Audit (best-effort) -----------------------------------------------
  await logAudit({
    action: "interview.transcript_saved",
    entityType: "interview",
    entityId: id,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    interviewId: id,
    metadata: { interviewId: id, length: transcript.length, source: "manual_paste" },
  });

  return Response.json({ ok: true, wordCount });
}
