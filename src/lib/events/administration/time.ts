// Wall-clock times in a venue's zone, and the instants they mean.
//
// A door time is a fact about the VENUE, which is why the event row carries an
// IANA zone alongside its two instants. An administrator in Lisbon typing 19:00
// for a Leicester event means 19:00 in Leicester, so every conversion here goes
// through the event's own zone and never through the server's or the browser's.
//
// Pure: no database, no network, no ambient clock. The offsets come from Intl,
// so historical and future DST rules are whatever the platform's zone data
// says, rather than a table in this repository that would go stale.

/** What `timezone` was offset from UTC at a given instant, in milliseconds. */
function offsetAt(instantMs: number, timezone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone, hour12: false,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    })
      .formatToParts(new Date(instantMs))
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  const asZone = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    // en-GB with hour12:false renders midnight as "24", which Date.UTC would
    // read as the next day.
    Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return asZone - instantMs;
}

const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

/**
 * "2026-12-01T19:00" in Europe/London → the ISO instant it names.
 *
 * Two passes. The first guesses the offset by pretending the wall time is UTC;
 * the second asks again at the instant that guess produced. Without the second
 * pass a door time within an hour of a clock change resolves an hour out —
 * which for a British venue is a real evening in March and one in October, not
 * a hypothetical.
 *
 * Returns null for anything that is not a complete date AND time. A bare date
 * is refused rather than assumed to mean midnight: a door time without a time
 * is not a door time.
 */
export function zonedInstant(wall: string, timezone: string): string | null {
  if (!WALL.test(wall)) return null;
  const wallAsUtc = Date.parse(`${wall}Z`);
  if (Number.isNaN(wallAsUtc)) return null;
  try {
    const firstGuess = wallAsUtc - offsetAt(wallAsUtc, timezone);
    return new Date(wallAsUtc - offsetAt(firstGuess, timezone)).toISOString();
  } catch {
    // An unusable zone name. The service validates the zone itself and returns
    // a field-level message; refusing here keeps this function total.
    return null;
  }
}

/**
 * The inverse: an ISO instant → the value a `datetime-local` input wants,
 * expressed in the venue's zone.
 *
 * Without this an edit form round-trips through the SERVER's zone, so opening
 * and saving an event without touching it would move its door time.
 */
export function toZonedInput(iso: string | null | undefined, timezone: string): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone, hour12: false,
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit",
      })
        .formatToParts(new Date(ms))
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, part.value]),
    );
    const hour = String(Number(parts.hour) % 24).padStart(2, "0");
    return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}`;
  } catch {
    return "";
  }
}
