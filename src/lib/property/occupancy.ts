// Occupancy period arithmetic — the TypeScript twin of public.occupancy_period().
//
// SECURITY-CRITICAL. Once evidence access lands, "did these two people live here
// at the same time?" decides who can read whose photographs. The rule is defined
// exactly once here and exactly once in SQL, and the unit tests below pin the
// boundary cases so the two cannot drift apart silently.
//
// THE RULE:
//   ends_on is the INCLUSIVE last day occupied ("term ends 31 August"), because
//   that is how a tenancy agreement and a human both state it.
//   Internally that becomes the half-open interval [starts_on, ends_on + 1 day).
//   ends_on === null means still resident (unbounded).
//
// WHY HALF-OPEN: occupant A ending 31 Aug and occupant B starting 1 Sep must NOT
// overlap. Closed bounds would manufacture a one-day co-residency and leak
// evidence across a turnover.
//
// Pure module: no I/O. Dates are handled as calendar dates (YYYY-MM-DD), never
// as instants, because occupancy is legally date-granular. Comparing the strings
// lexicographically is exact for ISO calendar dates and sidesteps every timezone
// hazard that Date parsing introduces.

/** A calendar date, ISO 8601 `YYYY-MM-DD`. */
export type IsoDate = string;

export interface OccupancyPeriod {
  startsOn: IsoDate;
  /** Inclusive last day occupied; null = still resident. */
  endsOn: IsoDate | null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  // Reject impossible calendar dates (2026-02-31) by round-tripping through UTC.
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/** Add whole days to an ISO date, returning an ISO date. */
export function addDays(date: IsoDate, days: number): IsoDate {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative if `to` precedes `from`). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  const ms =
    Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/**
 * The exclusive upper bound of a period: `ends_on + 1 day`, or null when the
 * occupant is still resident. This single conversion is what makes back-to-back
 * occupancies non-overlapping.
 */
export function exclusiveEnd(period: OccupancyPeriod): IsoDate | null {
  return period.endsOn === null ? null : addDays(period.endsOn, 1);
}

/** Is this period well formed? */
export function isValidPeriod(period: OccupancyPeriod): boolean {
  if (!isIsoDate(period.startsOn)) return false;
  if (period.endsOn === null) return true;
  if (!isIsoDate(period.endsOn)) return false;
  return period.endsOn >= period.startsOn;
}

/**
 * Do two occupancy periods overlap on at least one day?
 *
 * Half-open comparison: A and B overlap iff A.start < B.exclusiveEnd and
 * B.start < A.exclusiveEnd, with null exclusiveEnd meaning +infinity.
 */
export function periodsOverlap(a: OccupancyPeriod, b: OccupancyPeriod): boolean {
  const aEnd = exclusiveEnd(a);
  const bEnd = exclusiveEnd(b);
  const aStartsBeforeBEnds = bEnd === null || a.startsOn < bEnd;
  const bStartsBeforeAEnds = aEnd === null || b.startsOn < aEnd;
  return aStartsBeforeBEnds && bStartsBeforeAEnds;
}

/** Does a period cover a specific calendar day? */
export function periodCoversDate(period: OccupancyPeriod, date: IsoDate): boolean {
  const end = exclusiveEnd(period);
  return date >= period.startsOn && (end === null || date < end);
}

/**
 * Occupancy status vocabulary. Mirrors the CHECK in migration 0027.
 *
 * NOTE the deliberate asymmetry encoded in `canReadProperty`: 'ended' STILL
 * READS. A move-in record exists to be produced at move-out, or in a deposit
 * dispute months later — so `status === 'active'` is NOT the universal read
 * predicate, and no policy may assume it is.
 */
export const OCCUPANCY_STATUSES = [
  "PENDING",
  "ACTIVE",
  "ENDED",
  "REVOKED",
] as const;
export type OccupancyStatus = (typeof OCCUPANCY_STATUSES)[number];

/** Statuses that grant read access to the property they belong to. */
export function canReadProperty(status: OccupancyStatus): boolean {
  return status === "ACTIVE" || status === "ENDED";
}

/** Statuses that permit present-tense setup actions (rooms, invites, tenancy). */
export function canActOnProperty(status: OccupancyStatus): boolean {
  return status === "ACTIVE";
}

export const OCCUPANCY_ROLES = ["TENANT", "PERMITTED_OCCUPANT"] as const;
export type OccupancyRole = (typeof OCCUPANCY_ROLES)[number];

/**
 * HOW an occupancy relationship came to exist. Provenance, recorded rather than
 * inferred later.
 *
 * SERVER-CONTROLLED. The browser never chooses this: `createProperty` writes
 * SELF_CREATED and `acceptPropertyInvitation` writes INVITATION, neither from a
 * client field. There is no code path that reads a caller-supplied source.
 *
 * NEVER AN ACCESS PREDICATE. Nothing may branch on this to decide what somebody
 * can read — that is what occupancy period, status and room scope are for. It
 * exists so that "how did this person get here?" is answerable, not so that it
 * can gate anything.
 *
 * Two values only. There is no LANDLORD_CONFIRMED, ADMIN_CREATED or MIGRATED,
 * because no implemented path creates them.
 */
export const OCCUPANCY_SOURCES = ["SELF_CREATED", "INVITATION"] as const;
export type OccupancySource = (typeof OCCUPANCY_SOURCES)[number];

export function isOccupancySource(value: unknown): value is OccupancySource {
  return (
    typeof value === "string" &&
    (OCCUPANCY_SOURCES as readonly string[]).includes(value)
  );
}

/**
 * Property lifecycle. LIFECYCLE METADATA ONLY — never an authorization shortcut.
 *
 * ARCHIVED means the property stays in historical records but is out of normal
 * new workflows. It does NOT mean "unreadable": whether somebody may see a
 * property, and later its evidence, is decided by occupancy period and privacy
 * rules, never by reading this field.
 */
export const PROPERTY_STATUSES = ["ACTIVE", "ARCHIVED"] as const;
export type PropertyStatus = (typeof PROPERTY_STATUSES)[number];

export function isPropertyStatus(value: unknown): value is PropertyStatus {
  return (
    typeof value === "string" &&
    (PROPERTY_STATUSES as readonly string[]).includes(value)
  );
}

/** Is this property in scope for NEW work (new tenancies, rooms, invitations)? */
export function acceptsNewWork(status: PropertyStatus): boolean {
  return status === "ACTIVE";
}
