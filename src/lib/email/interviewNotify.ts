// Server-only helpers that email a candidate about their interview booking.
// Shared by the candidate slot-pick (book/actions) and the admin reschedule /
// cancel (admin/interviews/actions) so the copy + calendar links stay identical.
// Both are best-effort: callers wrap them so a provider hiccup never fails the
// underlying write.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { getAppBaseUrl, getCandidateBookingPath } from "@/lib/cal/client";
import { googleCalendarUrl } from "@/lib/calendar";
import {
  sendInterviewConfirmation,
  sendInterviewCancellation,
} from "@/lib/email/resend";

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

/** Email the candidate a confirmation (or, if `updated`, a "time changed")
 *  with the UK time, joining link, and add-to-calendar links. No-ops if the
 *  interview has no booked time or the applicant has no email. */
export async function notifyInterviewConfirmed(
  interviewId: string,
  opts?: { updated?: boolean },
): Promise<void> {
  const db = supabaseAdmin();
  const { data: iv } = await db
    .from("interviews")
    .select("scheduled_at, meeting_url, duration_minutes, applicant_id")
    .eq("id", interviewId)
    .maybeSingle();
  if (!iv?.scheduled_at) return;

  const { data: app } = await db
    .from("applicants")
    .select("email, full_name")
    .eq("id", iv.applicant_id)
    .maybeSingle();
  if (!app?.email) return;

  const dm = iv.duration_minutes;
  const durationMinutes = typeof dm === "number" && dm > 0 ? Math.round(dm) : 30;
  const detailsUrl = `${getAppBaseUrl()}${getCandidateBookingPath(interviewId)}`;
  const googleUrl = googleCalendarUrl({
    title: "Accqui interview",
    startIso: iv.scheduled_at,
    durationMinutes,
    description:
      "Your Accqui interview. An honest conversation, not an interrogation.",
    location: iv.meeting_url ?? detailsUrl,
  });

  await sendInterviewConfirmation(
    app.email,
    app.full_name ?? "",
    {
      whenLabel: UK_WHEN_FMT.format(new Date(iv.scheduled_at)),
      durationLabel: `${durationMinutes} minutes`,
      meetingUrl: iv.meeting_url ?? "",
      googleUrl,
      icsUrl: `${detailsUrl}/calendar`,
      detailsUrl,
      updated: opts?.updated ?? false,
    },
    { entityType: "applicant", entityId: iv.applicant_id },
  );
}

/** Email the candidate that their interview was cancelled. No-ops without an
 *  email on file. */
export async function notifyInterviewCancelled(interviewId: string): Promise<void> {
  const db = supabaseAdmin();
  const { data: iv } = await db
    .from("interviews")
    .select("applicant_id")
    .eq("id", interviewId)
    .maybeSingle();
  if (!iv) return;

  const { data: app } = await db
    .from("applicants")
    .select("email, full_name")
    .eq("id", iv.applicant_id)
    .maybeSingle();
  if (!app?.email) return;

  await sendInterviewCancellation(app.email, app.full_name ?? "", {
    entityType: "applicant",
    entityId: iv.applicant_id,
  });
}
