// Per-room ACCEPTED-PHOTO counts for the Move-In Hub — the pure core.
//
// Pure module: no I/O. Given the accepted-photo rows for an inspection (already
// filtered at the database to media_type='PHOTO' AND status='READY') and the
// viewer's standing, it decides each room's DISCLOSABLE count. The reader owns
// the query; this owns the disclosure rule, so the rule is unit-testable and
// lives in exactly one place.
//
// ── SCOPE (approved 2026-08-17; see docs/architecture/move-in-hub-2a2-data-contract-audit.md) ──
//   • SHARED room  → HOUSEHOLD aggregate: every authorised participant's accepted
//     photos for that room. Rows only exist for this inspection's participants
//     (property_media's composite FKs pin each row to one), so counting the
//     inspection's SHARED rows for a room IS "all authorised participants".
//     Disclosed to the SAME audience that already sees the room and its workflow
//     status — anyone whose occupancy overlaps the inspection window
//     (`canViewInspectionSetup`), NOT only participants (the approved audience).
//   • PRIVATE room → returned ONLY to the room's temporally-assigned occupant.
//     For any other viewer the count is `null` — NON-DISCLOSURE, never `0`. A
//     private room's evidence is pinned to `subject_occupancy_id`, so the
//     assigned occupant's own count is all there is to show them. (Assignment,
//     not participation: an assigned occupant's own room is their own evidence.)
//
// ── WHY THIS DOES NOT WIDEN EVIDENCE ACCESS ────────────────────────────────
// A COUNT is shared-room PROGRESS — one aggregate integer alongside the room
// statuses the setup-view audience already sees. The BYTES are the evidence, and
// 0031's RLS keeps them uploader-only; nothing here touches that seam. So
// `canViewInspectionSetup` remains "explicitly NOT an evidence grant": no
// photograph, path, identity or timestamp crosses it — only a tally.
//
// It produces ONLY an integer (or null) per room. `subject_occupancy_id` is used
// here to filter and is NEVER returned; uploader identity, timestamps, filenames,
// paths and media ids never enter this module at all.

import {
  isOccupancyAssignedToPrivateRoomAtInspection,
  type InspectionRef,
  type RoomAssignmentRef,
} from "./inspection-access";

/** One accepted-photo row, reduced to only what the count decision needs. */
export interface AcceptedPhotoRow {
  inspectionRoomId: string;
  roomScopeSnapshot: "SHARED" | "PRIVATE";
  /** The private-room subject; null for SHARED rows (the privacy pin, 0031). */
  subjectOccupancyId: string | null;
}

/** A room, reduced to what the count decision needs. */
export interface RoomForCount {
  /** inspection_rooms.id */
  id: string;
  /** the live property_rooms.id the assignment is keyed on */
  propertyRoomId: string;
  scope: "SHARED" | "PRIVATE";
}

/**
 * Each room's disclosable accepted-photo count, keyed by `inspection_rooms.id`.
 *
 * SHARED → household aggregate (an integer, ≥ 0). PRIVATE → the viewer's own
 * count when they are the room's assigned occupant for this window, else `null`.
 * `null` is deliberate and distinct from `0`: it means "not disclosed to you",
 * not "zero photos".
 */
export function computeAcceptedPhotoCounts(
  rows: readonly AcceptedPhotoRow[],
  rooms: readonly RoomForCount[],
  viewer: { occupancyId: string },
  assignments: readonly RoomAssignmentRef[],
  inspection: Pick<InspectionRef, "windowStartsOn" | "windowEndsOn">,
): Map<string, number | null> {
  const counts = new Map<string, number | null>();

  for (const room of rooms) {
    if (room.scope === "SHARED") {
      let n = 0;
      for (const r of rows) {
        if (r.inspectionRoomId === room.id && r.roomScopeSnapshot === "SHARED") n += 1;
      }
      counts.set(room.id, n);
      continue;
    }

    // PRIVATE: only the temporally-assigned occupant sees a count at all.
    const isViewersRoom = isOccupancyAssignedToPrivateRoomAtInspection(
      viewer.occupancyId,
      room.propertyRoomId,
      assignments,
      inspection,
    );
    if (!isViewersRoom) {
      counts.set(room.id, null);
      continue;
    }

    let n = 0;
    for (const r of rows) {
      if (
        r.inspectionRoomId === room.id &&
        r.roomScopeSnapshot === "PRIVATE" &&
        r.subjectOccupancyId === viewer.occupancyId
      ) {
        n += 1;
      }
    }
    counts.set(room.id, n);
  }

  return counts;
}
