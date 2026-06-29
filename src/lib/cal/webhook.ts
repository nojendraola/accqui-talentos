// Cal.com webhook helpers — server-only. Signature verification + defensive
// payload parsing for the booking events we act on (created / rescheduled /
// cancelled). Kept out of the route handler so it is unit-testable.
//
// Cal signs the RAW request body with the webhook secret (HMAC-SHA256) and
// sends it hex-encoded in the `X-Cal-Signature-256` header.

import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyCalSignature(
  secret: string,
  signature: string,
  body: string,
): boolean {
  try {
    if (!secret || !signature) return false;
    const expected = createHmac("sha256", secret).update(body, "utf8").digest("hex");
    const a = Buffer.from(signature, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function str(v: unknown): string | null {
  if (typeof v === "string") {
    const t = v.trim();
    return t.length > 0 ? t : null;
  }
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

export interface CalBooking {
  /** Cal booking uid (stored as interviews.cal_booking_id). */
  uid: string | null;
  /** ISO start time of the booked slot. */
  startTime: string | null;
  /** Primary attendee email — the candidate. */
  attendeeEmail: string | null;
  /** Our interview id, IF the booking carried it in metadata/responses. */
  interviewId: string | null;
  /** Meeting/join link if Cal provided one. */
  meetingUrl: string | null;
}

/**
 * Pull the fields we need out of a Cal webhook payload, defensively across Cal
 * v1/v2 shapes. Anything missing comes back null and the route decides what to
 * do (it never assumes a field is present).
 */
export function parseCalBooking(payload: Record<string, unknown>): CalBooking {
  const uid = str(payload.uid) ?? str(payload.bookingId);
  const startTime = str(payload.startTime) ?? str(asObj(payload.booking).startTime);
  const attendees = Array.isArray(payload.attendees) ? payload.attendees : [];
  const attendeeEmail = str(asObj(attendees[0]).email);
  const meta = asObj(payload.metadata);
  const responses = asObj(payload.responses);
  const interviewId =
    str(meta.interviewId) ??
    str(asObj(responses.interviewId).value) ??
    str(responses.interviewId);
  const meetingUrl =
    str(payload.videoCallUrl) ??
    str(asObj(payload.metadata).videoCallUrl) ??
    str(payload.location);
  return { uid, startTime, attendeeEmail, interviewId, meetingUrl };
}
