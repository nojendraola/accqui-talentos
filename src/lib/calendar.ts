// Calendar helpers for interview bookings — "add to calendar" links + .ics.
//
// Times are stored as UTC ISO strings (interviews.scheduled_at); calendar
// formats want compact UTC stamps (YYYYMMDDTHHMMSSZ). Display formatting (the
// human "Monday 23 June, 2:00 pm" label) is done with Europe/London elsewhere;
// calendars carry the absolute instant and each client shows it in the
// recipient's own zone.

export interface CalendarEvent {
  title: string;
  /** ISO 8601 UTC start. */
  startIso: string;
  durationMinutes: number;
  description?: string;
  /** Meeting link or booking page. */
  location?: string;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Date -> "YYYYMMDDTHHMMSSZ" (UTC), the form Google + iCalendar both accept. */
function toStamp(d: Date): string {
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function endDate(startIso: string, durationMinutes: number): Date {
  const start = new Date(startIso);
  const mins = Number.isFinite(durationMinutes) && durationMinutes > 0 ? durationMinutes : 30;
  return new Date(start.getTime() + mins * 60_000);
}

/** A Google Calendar "add event" template URL. Works for any Google account. */
export function googleCalendarUrl(ev: CalendarEvent): string {
  const start = new Date(ev.startIso);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: ev.title,
    dates: `${toStamp(start)}/${toStamp(endDate(ev.startIso, ev.durationMinutes))}`,
  });
  if (ev.description) params.set("details", ev.description);
  if (ev.location) params.set("location", ev.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

// Escape text for an iCalendar value (RFC 5545): backslash, comma, semicolon,
// and newlines.
function icsEscape(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** A complete .ics document for one event (Apple Calendar, Outlook, etc.). */
export function buildIcs(ev: CalendarEvent & { uid: string }): string {
  const start = new Date(ev.startIso);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Accqui//Interview//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${ev.uid}`,
    `DTSTAMP:${toStamp(new Date())}`,
    `DTSTART:${toStamp(start)}`,
    `DTEND:${toStamp(endDate(ev.startIso, ev.durationMinutes))}`,
    `SUMMARY:${icsEscape(ev.title)}`,
  ];
  if (ev.description) lines.push(`DESCRIPTION:${icsEscape(ev.description)}`);
  if (ev.location) lines.push(`LOCATION:${icsEscape(ev.location)}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  // iCalendar requires CRLF line endings.
  return lines.join("\r\n") + "\r\n";
}
