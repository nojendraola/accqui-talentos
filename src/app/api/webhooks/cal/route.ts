// POST /api/webhooks/cal — Cal.com booking events.
//
// When a candidate books / reschedules / cancels their interview on Cal, write
// it back to the matching interviews row (scheduled_at + cal_booking_id +
// meeting_url) and advance the applicant to interview_booked, so out-of-app Cal
// bookings appear in the admin interview section automatically.
//
// Set up in Cal: add a webhook to <site>/api/webhooks/cal subscribed to
// Booking Created / Rescheduled / Cancelled, set a secret, and put the same
// value in CAL_WEBHOOK_SECRET. With no secret set this is a safe no-op.
//
// Mapping a Cal booking to an interview, in priority order: an explicit
// interviewId carried in the booking metadata, then a cal_booking_id we already
// stored, then the attendee email -> applicant -> their interview row.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { verifyCalSignature, parseCalBooking } from "@/lib/cal/webhook";
import { APPLICATION_STATUSES, type ApplicationStatus } from "@/lib/admin/status";
import type { Database } from "@/lib/supabase/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Terminal/parked states a Cal booking must never resurrect (mirrors the
// self-select booking guard).
const NEVER_AUTO_ADVANCE: ReadonlySet<ApplicationStatus> = new Set([
  "waitlisted",
  "rejected",
  "withdrawn",
]);
function rank(s: ApplicationStatus): number {
  const i = APPLICATION_STATUSES.indexOf(s);
  return i === -1 ? -1 : i;
}

type InterviewMatch = { id: string; applicant_id: string; outcome: string };

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.CAL_WEBHOOK_SECRET;
  const body = await req.text();

  // Without a signing secret we cannot trust the payload, so we never act on it.
  if (!secret) {
    console.warn("[cal-webhook] CAL_WEBHOOK_SECRET not set; ignoring event.");
    return new Response(null, { status: 200 });
  }

  const signature = req.headers.get("x-cal-signature-256") ?? "";
  if (!verifyCalSignature(secret, signature, body)) {
    return new Response("invalid signature", { status: 401 });
  }

  let event: { triggerEvent?: string; payload?: Record<string, unknown> };
  try {
    event = JSON.parse(body) as typeof event;
  } catch {
    return new Response("invalid json", { status: 400 });
  }

  const trigger = event.triggerEvent ?? "";
  const { uid, startTime, attendeeEmail, interviewId, meetingUrl } = parseCalBooking(
    event.payload ?? {},
  );

  const db = supabaseAdmin();

  // Resolve the interview row: explicit interviewId, then a stored cal_booking_id,
  // then the attendee email -> applicant -> most recent interview.
  async function findInterview(): Promise<InterviewMatch | null> {
    if (interviewId && UUID_RE.test(interviewId)) {
      const { data } = await db
        .from("interviews")
        .select("id, applicant_id, outcome")
        .eq("id", interviewId)
        .maybeSingle();
      if (data) return data as InterviewMatch;
    }
    if (uid) {
      const { data } = await db
        .from("interviews")
        .select("id, applicant_id, outcome")
        .eq("cal_booking_id", uid)
        .maybeSingle();
      if (data) return data as InterviewMatch;
    }
    if (attendeeEmail) {
      const { data: applicant } = await db
        .from("applicants")
        .select("id")
        .ilike("email", attendeeEmail)
        .maybeSingle();
      if (applicant) {
        const { data } = await db
          .from("interviews")
          .select("id, applicant_id, outcome")
          .eq("applicant_id", applicant.id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (data) return data as InterviewMatch;
      }
    }
    return null;
  }

  const iv = await findInterview();
  if (!iv) {
    // Accept + ignore so Cal does not retry forever; log enough to trace it.
    console.warn("[cal-webhook] no matching interview", { trigger, attendeeEmail, interviewId, uid });
    return new Response(null, { status: 200 });
  }

  if (trigger === "BOOKING_CANCELLED") {
    await db
      .from("interviews")
      .update({ outcome: "cancelled", scheduled_at: null })
      .eq("id", iv.id);
    await logAudit({
      action: "interview.cal_cancelled",
      entityType: "interview",
      entityId: iv.id,
      applicantId: iv.applicant_id,
      metadata: { cal_booking_id: uid },
    });
    return new Response(null, { status: 200 });
  }

  if (trigger === "BOOKING_CREATED" || trigger === "BOOKING_RESCHEDULED") {
    if (!startTime || Number.isNaN(Date.parse(startTime))) {
      console.warn("[cal-webhook] missing/invalid startTime", { trigger });
      return new Response(null, { status: 200 });
    }
    const update: Database["public"]["Tables"]["interviews"]["Update"] = {
      scheduled_at: new Date(startTime).toISOString(),
    };
    if (uid) update.cal_booking_id = uid;
    if (meetingUrl) update.meeting_url = meetingUrl;
    // Reactivate a previously-cancelled interview; never clobber a recorded
    // outcome like passed/failed.
    if (iv.outcome === "cancelled") update.outcome = "pending";

    await db.from("interviews").update(update).eq("id", iv.id);

    // Forward-only advance to interview_booked.
    const { data: applicant } = await db
      .from("applicants")
      .select("status")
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
    }

    await logAudit({
      action: "interview.cal_booked",
      entityType: "interview",
      entityId: iv.id,
      applicantId: iv.applicant_id,
      metadata: { cal_booking_id: uid, scheduled_at: startTime, trigger },
    });
    return new Response(null, { status: 200 });
  }

  // Any other Cal event: accept + ignore.
  return new Response(null, { status: 200 });
}
