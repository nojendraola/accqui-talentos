"use server";

// Server action for recording interview consent from the candidate booking page.
//
// The visitor is NOT authenticated — the interview-id UUID in the link is the
// capability, exactly as it is on the booking page. We validate that the id
// looks like a UUID and that the interview exists before writing, then update
// the consent columns on the interviews row with the service-role client.

import { supabaseAdmin } from "@/lib/supabase/admin";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ConsentChoices {
  recording: boolean;
  transcript: boolean;
  feedbackProcessing: boolean;
}

/**
 * Record a candidate's interview consent choices.
 *
 * Validates that the interviewId is a well-formed UUID and that an interview
 * row exists for it, then writes the three consent booleans and a timestamp.
 * Returns { ok: true } on success, { ok: false, error } on failure.
 */
export async function recordInterviewConsent(
  interviewId: string,
  consents: ConsentChoices,
): Promise<{ ok: boolean; error?: string }> {
  // Guard: UUID format check keeps malformed ids from hitting the DB.
  if (!UUID_RE.test(interviewId)) {
    return { ok: false, error: "Invalid interview link." };
  }

  // Guard: consent values must be booleans (callers from client should always
  // send booleans, but we defensively coerce to avoid silent DB type errors).
  const recording = Boolean(consents.recording);
  const transcript = Boolean(consents.transcript);
  const feedbackProcessing = Boolean(consents.feedbackProcessing);

  const db = supabaseAdmin();

  try {
    // Confirm the interview exists — the id is the capability, so this is the
    // only verification we need.
    const { data: existing, error: readErr } = await db
      .from("interviews")
      .select("id")
      .eq("id", interviewId)
      .maybeSingle();

    if (readErr) throw readErr;
    if (!existing) return { ok: false, error: "Interview not found." };

    const { error: updateErr } = await db
      .from("interviews")
      .update({
        interview_recording_consent: recording,
        interview_transcript_consent: transcript,
        feedback_processing_consent: feedbackProcessing,
        consent_timestamp: new Date().toISOString(),
      })
      .eq("id", interviewId);

    if (updateErr) throw updateErr;

    return { ok: true };
  } catch (err) {
    console.error("recordInterviewConsent error:", err);
    return {
      ok: false,
      error: "Couldn't save your preferences right now. Please try again.",
    };
  }
}
