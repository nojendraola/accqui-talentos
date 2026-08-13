// Resolving WHO is acting, for one specific inspection.
//
// ── WHY THIS EXISTS ────────────────────────────────────────────────────────
// `getPropertyAuthority()` answers "does this user have standing at this
// property?" by picking ONE occupancy — active, else the most recent by start
// date. That is the right answer for property-level questions and the wrong one
// for evidence, because a person can occupy the same property in more than one
// separate period:
//
//   Occupancy A  2025-06 → 2026-05   (they lived there, left)
//   Occupancy B  2027-01 → 2028-01   (they came back)
//   Inspection      2027-02          (belongs to B)
//
// Asking "which occupancy?" first and then looking for a participant binds the
// evidence to A — the globally most recent ACTIVE one — and the participant
// lookup then misses, so a legitimate occupant is refused. Worse, if the
// preference ever changed the same shape would attach evidence to the WRONG
// tenancy period, which is a provenance error rather than a lockout.
//
// ── THE FIX: INVERT THE LOOKUP ─────────────────────────────────────────────
// We never choose an occupancy. The PARTICIPANT ROW already names the exact
// occupancy the inspection was set up with, so we take the user's occupancies at
// the property, find the participant for THIS inspection whose occupancy is one
// of them, and let that row select the occupancy. Exactly one match is required:
// zero means no standing, and more than one means the data is ambiguous, which
// is refused rather than resolved by a tie-break. Ambiguity that cannot be
// resolved honestly must not be resolved at all — a guess here silently
// mislabels whose evidence this is.
//
// Pure module: no I/O. The caller fetches the rows; this decides.

import { occupancyOverlapsInspection, type InspectionRef, type OccupancyRef } from "./inspection-access";
import type { OccupancyStatus } from "./occupancy";

/** One of the user's occupancies at the property, as fetched. */
export interface ActorOccupancy {
  id: string;
  propertyId: string;
  userId: string;
  status: OccupancyStatus;
  startsOn: string;
  /** INCLUSIVE last day, or null for open-ended. */
  endsOn: string | null;
}

/** A participant row on the inspection, as fetched. */
export interface ActorParticipant {
  id: string;
  inspectionId: string;
  propertyId: string;
  propertyOccupancyId: string;
  status: string;
}

export type ActorResolution =
  | {
      ok: true;
      participant: ActorParticipant;
      occupancy: ActorOccupancy;
    }
  | {
      ok: false;
      reason:
        | "NO_OCCUPANCY"
        | "NO_PARTICIPANT"
        | "AMBIGUOUS_PARTICIPANT"
        | "PROPERTY_MISMATCH"
        | "OCCUPANCY_OUTSIDE_WINDOW";
    };

/**
 * Bind an authenticated user to the exact participant + occupancy for ONE
 * inspection.
 *
 * `occupancies` must be every occupancy the user holds at the inspection's
 * property — filtering to "the active one" before calling defeats the whole
 * point. `participants` must be the participant rows for that inspection.
 *
 * Fails closed on every ambiguity. Callers must treat a false result as "no
 * standing" and must never fall back to a property-level authority check.
 */
export function resolveInspectionActor(
  occupancies: readonly ActorOccupancy[],
  participants: readonly ActorParticipant[],
  inspection: InspectionRef,
): ActorResolution {
  const mine = occupancies.filter((o) => o.propertyId === inspection.propertyId);
  if (mine.length === 0) return { ok: false, reason: "NO_OCCUPANCY" };

  const byId = new Map(mine.map((o) => [o.id, o]));

  // The participant row selects the occupancy — we do not.
  const matches = participants.filter(
    (p) => p.inspectionId === inspection.id && byId.has(p.propertyOccupancyId),
  );

  if (matches.length === 0) return { ok: false, reason: "NO_PARTICIPANT" };
  // Two participant rows for the same person on one inspection means two of
  // their occupancy periods were both enrolled. There is no honest way to pick,
  // so nothing is picked.
  if (matches.length > 1) return { ok: false, reason: "AMBIGUOUS_PARTICIPANT" };

  const participant = matches[0];
  const occupancy = byId.get(participant.propertyOccupancyId)!;

  // Belt and braces: the participant, the occupancy and the inspection must all
  // name the same property. A composite FK enforces this in the database; a
  // disagreement here means we are reading something we should not act on.
  if (
    participant.propertyId !== inspection.propertyId ||
    occupancy.propertyId !== inspection.propertyId
  ) {
    return { ok: false, reason: "PROPERTY_MISMATCH" };
  }

  // Temporal: property membership alone never reaches an inspection. The
  // occupancy period must overlap the inspection window — the same rule that
  // governs viewing, applied to evidence.
  const ref: OccupancyRef = {
    id: occupancy.id,
    propertyId: occupancy.propertyId,
    status: occupancy.status,
    startsOn: occupancy.startsOn,
    endsOn: occupancy.endsOn,
  };
  if (!occupancyOverlapsInspection(ref, inspection)) {
    return { ok: false, reason: "OCCUPANCY_OUTSIDE_WINDOW" };
  }

  return { ok: true, participant, occupancy };
}
