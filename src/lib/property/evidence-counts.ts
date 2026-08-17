// Per-room ACCEPTED-PHOTO count DISCLOSURE for the Move-In Hub — the pure core.
//
// Pure module: no I/O. The COUNT itself is a grouped aggregate computed in
// Postgres (`accepted_photo_counts()`, migration 0041), so the application never
// fetches or materialises evidence rows to count them in memory. This module takes
// those per-room counts and applies the DISCLOSURE rule — who may see which count
// — so the rule is unit-testable and lives in exactly one place.
//
// ── SCOPE (approved 2026-08-17; see docs/architecture/move-in-hub-2a2-data-contract-audit.md) ──
//   • SHARED room  → the household aggregate the DB returned (an integer ≥ 0),
//     disclosed to the SAME occupancy-overlap audience that already sees the room
//     and its workflow status (`canViewInspectionSetup`) — the approved audience.
//   • PRIVATE room → disclosed ONLY to the room's temporally-assigned occupant.
//     The DB already scoped a private room's count to the viewer's own subject;
//     this returns `null` — NON-DISCLOSURE, never `0` — for a private room the
//     viewer is not assigned. (Assignment, not participation: an assigned
//     occupant's own room is their own evidence.)
//
// ── WHY THIS DOES NOT WIDEN EVIDENCE ACCESS ────────────────────────────────
// A COUNT is shared-room PROGRESS — one aggregate integer alongside the room
// statuses the setup-view audience already sees. The BYTES are the evidence, and
// 0031's RLS keeps them uploader-only; nothing here touches that seam. So
// `canViewInspectionSetup` remains "explicitly NOT an evidence grant".
//
// No id, path, hash, timestamp or subject ever enters this module — the aggregate
// returns only (inspection_room_id, accepted_photo_count).

import {
  isOccupancyAssignedToPrivateRoomAtInspection,
  type InspectionRef,
  type RoomAssignmentRef,
} from "./inspection-access";

/**
 * One room's DB-computed accepted-photo count, from `accepted_photo_counts()`:
 * PHOTO evidence in the READY state, already scoped to the viewer's own subject
 * for a PRIVATE room. Rooms the aggregate returned no row for simply have zero.
 */
export interface RoomAcceptedCount {
  inspectionRoomId: string;
  acceptedPhotoCount: number;
}

/** A room, reduced to what the disclosure decision needs. */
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
 * SHARED → the DB household aggregate (≥ 0). PRIVATE → the DB count (already the
 * viewer's own subject) when they are the room's assigned occupant for this
 * window, else `null`. `null` is deliberate and distinct from `0`: it means "not
 * disclosed to you", not "zero photos". A disclosable room the aggregate returned
 * no row for is `0` (a real zero).
 */
export function discloseAcceptedPhotoCounts(
  dbCounts: readonly RoomAcceptedCount[],
  rooms: readonly RoomForCount[],
  viewer: { occupancyId: string },
  assignments: readonly RoomAssignmentRef[],
  inspection: Pick<InspectionRef, "windowStartsOn" | "windowEndsOn">,
): Map<string, number | null> {
  const byRoom = new Map(dbCounts.map((c) => [c.inspectionRoomId, c.acceptedPhotoCount]));
  const out = new Map<string, number | null>();

  for (const room of rooms) {
    if (room.scope === "SHARED") {
      out.set(room.id, byRoom.get(room.id) ?? 0);
      continue;
    }

    // PRIVATE: only the temporally-assigned occupant sees a count at all. The DB
    // already scoped the count to the viewer's own subject, but a private room the
    // viewer is NOT assigned must read `null` (non-disclosure), never `0`.
    const isViewersRoom = isOccupancyAssignedToPrivateRoomAtInspection(
      viewer.occupancyId,
      room.propertyRoomId,
      assignments,
      inspection,
    );
    out.set(room.id, isViewersRoom ? (byRoom.get(room.id) ?? 0) : null);
  }

  return out;
}
