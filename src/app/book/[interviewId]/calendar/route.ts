// GET /book/[interviewId]/calendar — an .ics file for a booked interview.
// Unauthenticated: the interview-id UUID is the capability (same as the booking
// page). Only returns an event once a time is actually booked.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { buildIcs } from "@/lib/calendar";
import { getAppBaseUrl, getCandidateBookingPath } from "@/lib/cal/client";

export const runtime = "nodejs";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ interviewId: string }> },
): Promise<Response> {
  const { interviewId } = await params;
  if (!UUID_RE.test(interviewId)) {
    return new Response("Not found", { status: 404 });
  }

  const db = supabaseAdmin();
  const { data: iv } = await db
    .from("interviews")
    .select("scheduled_at, duration_minutes, meeting_url")
    .eq("id", interviewId)
    .maybeSingle();

  if (!iv || !iv.scheduled_at) {
    return new Response("No interview time is booked yet.", { status: 404 });
  }

  const location =
    iv.meeting_url ?? `${getAppBaseUrl()}${getCandidateBookingPath(interviewId)}`;
  const ics = buildIcs({
    uid: `interview-${interviewId}@accqui.com`,
    title: "Accqui interview",
    startIso: iv.scheduled_at,
    durationMinutes: iv.duration_minutes ?? 30,
    description:
      "Your Accqui interview. An honest conversation, not an interrogation." +
      (iv.meeting_url ? `\nJoin: ${iv.meeting_url}` : ""),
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
