// GET /book/[interviewId]/calendar — an .ics file for a booked interview.
// Unauthenticated: the interview-id UUID is the capability (same as the booking
// page). Only returns an event once a time is actually booked.

import { buildIcs } from "@/lib/calendar";
import { getAppBaseUrl, getCandidateBookingPath } from "@/lib/cal/client";
import { loadCandidateInterviewCalendar } from "@/modules/talent/interviews/application/load-candidate-interview-calendar";
import { createSupabaseCandidateCalendarRepository } from "@/modules/talent/interviews/infrastructure/supabase-candidate-calendar-repository";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ interviewId: string }> },
): Promise<Response> {
  const { interviewId } = await params;
  const result = await loadCandidateInterviewCalendar(
    interviewId,
    createSupabaseCandidateCalendarRepository(),
  );

  if (result.kind === "invalid-capability") {
    return new Response("Not found", { status: 404 });
  }

  if (result.kind === "not-booked") {
    return new Response("No interview time is booked yet.", { status: 404 });
  }

  const interview = result.interview;
  const location =
    interview.meetingUrl ??
    `${getAppBaseUrl()}${getCandidateBookingPath(interviewId)}`;
  const ics = buildIcs({
    uid: `interview-${interviewId}@accqui.com`,
    title: "Accqui interview",
    startIso: interview.scheduledAt,
    durationMinutes: interview.durationMinutes,
    description:
      "Your Accqui interview. An honest conversation, not an interrogation." +
      (interview.meetingUrl ? `\nJoin: ${interview.meetingUrl}` : ""),
    location,
  });

  return new Response(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="accqui-interview.ics"',
      "Cache-Control": "no-store",
    },
  });
}
