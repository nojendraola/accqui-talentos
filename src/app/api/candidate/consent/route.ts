// Candidate consent API route.
//
// GET  ?interviewId=<uuid>  — returns the current consent values for a given
//                             interview. The interview-id is the capability
//                             (unauthenticated; the link is private to the
//                             candidate).
//
// POST { interviewId, recording, transcript, feedbackProcessing }
//     — writes the consent values, exactly as the server action does.
//
// Both methods use the service-role client (supabaseAdmin) because the table
// is RLS-protected and the caller has no session. The UUID is the authority.

export const runtime = "nodejs";

import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── GET ───────────────────────────────────────────────────────────────────────

export async function GET(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  const interviewId = searchParams.get("interviewId") ?? "";

  if (!UUID_RE.test(interviewId)) {
    return Response.json({ error: "Invalid interview ID." }, { status: 400 });
  }

  const db = supabaseAdmin();
  const { data, error } = await db
    .from("interviews")
    .select(
      "interview_recording_consent, interview_transcript_consent, feedback_processing_consent, consent_timestamp",
    )
    .eq("id", interviewId)
    .maybeSingle();

  if (error) {
    console.error("GET /api/candidate/consent error:", error);
    return Response.json({ error: "Database error." }, { status: 500 });
  }
  if (!data) {
    return Response.json({ error: "Interview not found." }, { status: 404 });
  }

  return Response.json({
    recording: data.interview_recording_consent,
    transcript: data.interview_transcript_consent,
    feedbackProcessing: data.feedback_processing_consent,
    consent_timestamp: data.consent_timestamp,
  });
}

// ── POST ──────────────────────────────────────────────────────────────────────

const PostBody = z.object({
  interviewId: z.string().uuid({ message: "interviewId must be a valid UUID." }),
  recording: z.boolean(),
  transcript: z.boolean(),
  feedbackProcessing: z.boolean(),
});

export async function POST(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = PostBody.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid input.", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { interviewId, recording, transcript, feedbackProcessing } =
    parsed.data;

  const db = supabaseAdmin();

  // Confirm the interview exists (the id is the capability).
  const { data: existing, error: readErr } = await db
    .from("interviews")
    .select("id")
    .eq("id", interviewId)
    .maybeSingle();

  if (readErr) {
    console.error("POST /api/candidate/consent read error:", readErr);
    return Response.json({ error: "Database error." }, { status: 500 });
  }
  if (!existing) {
    return Response.json({ error: "Interview not found." }, { status: 404 });
  }

  const { error: updateErr } = await db
    .from("interviews")
    .update({
      interview_recording_consent: recording,
      interview_transcript_consent: transcript,
      feedback_processing_consent: feedbackProcessing,
      consent_timestamp: new Date().toISOString(),
    })
    .eq("id", interviewId);

  if (updateErr) {
    console.error("POST /api/candidate/consent update error:", updateErr);
    return Response.json({ error: "Database error." }, { status: 500 });
  }

  return Response.json({ ok: true });
}
