"use server";

// Server action for recording interview consent from the candidate booking page.
//
// The visitor is NOT authenticated — the interview-id UUID in the link is the
// capability, exactly as it is on the booking page. We validate that the id
// looks like a UUID and that the interview exists before writing, then update
// the consent columns on the interviews row with the service-role client.

import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  APPLICATION_STATUSES,
  type ApplicationStatus,
} from "@/lib/admin/status";
import { getAppBaseUrl, getCandidateBookingPath } from "@/lib/cal/client";
import { googleCalendarUrl } from "@/lib/calendar";
import { sendInterviewConfirmation } from "@/lib/email/resend";

// Human "Monday 23 June 2026, 2:00 pm" in UK time — the only zone we display.
const UK_WHEN_FMT = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
  timeZone: "Europe/London",
});

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Terminal/parked states a self-booking must never resurrect, mirroring the
// admin maybeAdvanceStatus guard (which we can't reuse here — that one needs an
// admin actor and this action is unauthenticated).
const NEVER_AUTO_ADVANCE: ReadonlySet<ApplicationStatus> = new Set([
  "waitlisted",
  "rejected",
  "withdrawn",
]);
function rank(s: ApplicationStatus): number {
  const i = APPLICATION_STATUSES.indexOf(s);
  return i === -1 ? -1 : i;
}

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

interface StoredSlot {
  start: string;
  durationMinutes: number;
}

/**
 * Record the candidate's chosen interview slot.
 *
 * Unauthenticated — the interview-id UUID is the capability (same as consent).
 * The chosen start time is re-validated SERVER-SIDE against the admin-offered
 * slots (never trust the client). On success it sets scheduled_at + duration and
 * advances the applicant to 'interview_booked' (forward-only, never resurrecting
 * a terminal state), attributing the audit row to the candidate. Idempotent: if
 * a time is already booked it returns ok without changing anything.
 */
export async function selectInterviewSlot(
  interviewId: string,
  slotStartIso: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!UUID_RE.test(interviewId)) {
    return { ok: false, error: "Invalid interview link." };
  }

  const db = supabaseAdmin();

  try {
    const { data: iv, error: readErr } = await db
      .from("interviews")
      .select("id, applicant_id, offered_slots, scheduled_at, meeting_url")
      .eq("id", interviewId)
      .maybeSingle();
    if (readErr) throw readErr;
    if (!iv) return { ok: false, error: "Interview not found." };

    // Already booked → idempotent no-op (don't let a double-click rebook).
    if (iv.scheduled_at) return { ok: true };

    const offered: StoredSlot[] = Array.isArray(iv.offered_slots)
      ? (iv.offered_slots as unknown as StoredSlot[])
      : [];

    // Match the picked start against an OFFERED slot (compare as instants so a
    // differing ISO format can't sneak past).
    const pickedMs = new Date(slotStartIso).getTime();
    const match = offered.find(
      (s) => s && new Date(s.start).getTime() === pickedMs,
    );
    if (!match || Number.isNaN(pickedMs)) {
      return { ok: false, error: "That time is no longer available. Please pick another." };
    }

    const { error: updateErr } = await db
      .from("interviews")
      .update({
        scheduled_at: new Date(match.start).toISOString(),
        duration_minutes:
          Number.isFinite(match.durationMinutes) && match.durationMinutes > 0
            ? Math.round(match.durationMinutes)
            : 30,
      })
      .eq("id", interviewId)
      .is("scheduled_at", null); // compare-and-set: lose gracefully to a concurrent book
    if (updateErr) throw updateErr;

    // Forward-only advance to interview_booked, attributed to the candidate.
    const { data: applicant } = await db
      .from("applicants")
      .select("status, email, full_name")
      .eq("id", iv.applicant_id)
      .maybeSingle();
    if (
      applicant &&
      !NEVER_AUTO_ADVANCE.has(applicant.status) &&
      rank("interview_booked") > rank(applicant.status)
    ) {
      await db
        .from("applicants")
        .update({ status: "interview_booked" })
        .eq("id", iv.applicant_id);
      await db.from("audit_logs").insert({
        action: "applicant.status.update",
        entity_type: "applicant",
        entity_id: iv.applicant_id,
        actor_email: "candidate (self-booked)",
        before: { status: applicant.status },
        after: { status: "interview_booked" },
        context: { reason: "interview.slot.select", interview_id: interviewId },
      });
    }

    // Confirm to the candidate — time, joining link (if set), add-to-calendar.
    // Best-effort: a provider hiccup must never fail the booking itself.
    try {
      if (applicant?.email) {
        const durationMinutes =
          Number.isFinite(match.durationMinutes) && match.durationMinutes > 0
            ? Math.round(match.durationMinutes)
            : 30;
        const startIso = new Date(match.start).toISOString();
        const detailsUrl = `${getAppBaseUrl()}${getCandidateBookingPath(interviewId)}`;
        const icsUrl = `${detailsUrl}/calendar`;
        const googleUrl = googleCalendarUrl({
          title: "Accqui interview",
          startIso,
          durationMinutes,
          description:
            "Your Accqui interview. An honest conversation, not an interrogation.",
          location: iv.meeting_url ?? detailsUrl,
        });
        await sendInterviewConfirmation(
          applicant.email,
          applicant.full_name ?? "",
          {
            whenLabel: UK_WHEN_FMT.format(new Date(startIso)),
            durationLabel: `${durationMinutes} minutes`,
            meetingUrl: iv.meeting_url ?? "",
            googleUrl,
            icsUrl,
            detailsUrl,
          },
          { entityType: "applicant", entityId: iv.applicant_id },
        );
      }
    } catch (mailErr) {
      console.error("selectInterviewSlot: confirmation email failed (non-fatal):", mailErr);
    }

    // Reflect the booking on the admin surfaces (best-effort; the /book page
    // refreshes itself via the client after this resolves).
    revalidatePath("/admin/interviews");
    revalidatePath(`/admin/applications/${iv.applicant_id}`);

    return { ok: true };
  } catch (err) {
    console.error("selectInterviewSlot error:", err);
    return {
      ok: false,
      error: "Couldn't book that time right now. Please try again.",
    };
  }
}
