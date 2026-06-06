// Cal.com integration helpers — dependency-free by design.
//
// The interview MVP is "manual-confirm": the candidate books via a plain
// Cal.com link (no embed SDK, no webhooks), and an admin records the booked
// details by hand afterwards. So all we need from Cal right now is a booking
// URL to point candidates at.
//
// Env (see .env.local):
//   CAL_BOOKING_URL    — the public Cal.com booking page (may be ABSENT). If it
//                        is missing we fall back gracefully to a "we'll email
//                        you times" message on the /book page.
//   CAL_API_KEY        — present, but unused for now (reserved for a future
//                        server-side Cal API integration; see the stub below).
//   CAL_EVENT_TYPE_ID  — may be EMPTY; only meaningful alongside the API.
//
// This module is safe to import from both Server Components and server actions.
// It reads only the server-side CAL_* vars, so never import it into a client
// component.

/**
 * The public Cal.com booking URL, or null if none is configured.
 *
 * Returns null (rather than throwing) when CAL_BOOKING_URL is absent or blank,
 * so callers can render a friendly fallback instead of erroring.
 */
export function getBookingUrl(): string | null {
  const raw = process.env.CAL_BOOKING_URL?.trim();
  return raw && raw.length > 0 ? raw : null;
}

/**
 * Whether a Cal.com booking link is configured at all. Thin sugar over
 * getBookingUrl() for readability at call sites.
 */
export function hasBookingUrl(): boolean {
  return getBookingUrl() !== null;
}

/**
 * Absolute base URL of this app, used to build candidate-facing links
 * (e.g. the /book/<interviewId> link we email out). Prefers
 * NEXT_PUBLIC_SITE_URL; falls back to the production host that the root
 * layout's metadataBase already uses. Always returned without a trailing
 * slash so callers can simply append a path.
 */
export function getAppBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const base = raw && raw.length > 0 ? raw : "https://join.accqui.com";
  return base.replace(/\/+$/, "");
}

/**
 * Build the candidate's booking page URL for a given interview id.
 * The interviewId UUID is the capability — anyone with the link can view that
 * interview's booking page (the link is only ever emailed to the candidate).
 */
export function getCandidateBookingPath(interviewId: string): string {
  return `/book/${interviewId}`;
}

// ---------------------------------------------------------------------------
// FUTURE: server-side Cal.com API usage (stub — intentionally not wired up).
//
// When we move beyond the manual-confirm MVP we can use CAL_API_KEY +
// CAL_EVENT_TYPE_ID to create/fetch bookings directly via Cal's REST API,
// rather than relying on an admin transcribing the booked time. Sketch:
//
//   export async function createCalBooking(input: {
//     start: string;            // ISO 8601
//     name: string;
//     email: string;
//     timeZone: string;
//   }) {
//     const apiKey = process.env.CAL_API_KEY;
//     const eventTypeId = process.env.CAL_EVENT_TYPE_ID;
//     if (!apiKey || !eventTypeId) return null; // not configured — no-op
//     const res = await fetch("https://api.cal.com/v2/bookings", {
//       method: "POST",
//       headers: {
//         Authorization: `Bearer ${apiKey}`,
//         "Content-Type": "application/json",
//         "cal-api-version": "2024-08-13",
//       },
//       body: JSON.stringify({
//         eventTypeId: Number(eventTypeId),
//         start: input.start,
//         attendee: { name: input.name, email: input.email, timeZone: input.timeZone },
//       }),
//     });
//     if (!res.ok) throw new Error(`Cal API failed: ${res.status}`);
//     return res.json();
//   }
//
// A Cal webhook handler (booking.created → set interview.scheduled_at,
// meeting_url, cal_booking_id; bump applicant status to interview_booked)
// would then replace the manual recording step. Out of scope for Phase 1E.
// ---------------------------------------------------------------------------
