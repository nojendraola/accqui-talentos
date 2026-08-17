// The Move-In Hub's per-room accepted-photo count — the DISCLOSURE RULE, in
// isolation. The reader owns the query (media_type='PHOTO' AND status='READY');
// this owns who may see what, so the one-way disclosure decision (household for
// SHARED, assigned-occupant-only for PRIVATE) is pinned here.

import { describe, expect, it } from "vitest";
import {
  computeAcceptedPhotoCounts,
  type AcceptedPhotoRow,
  type RoomForCount,
} from "@/lib/property/evidence-counts";
import type { RoomAssignmentRef } from "@/lib/property/inspection-access";

// September window; an assignment that overlaps it, and one that ended before it.
const WINDOW = { windowStartsOn: "2026-09-01", windowEndsOn: "2026-09-14" };
const VIEWER = { occupancyId: "occ-viewer" };

function shared(inspectionRoomId: string): AcceptedPhotoRow {
  return { inspectionRoomId, roomScopeSnapshot: "SHARED", subjectOccupancyId: null };
}
function priv(inspectionRoomId: string, subjectOccupancyId: string): AcceptedPhotoRow {
  return { inspectionRoomId, roomScopeSnapshot: "PRIVATE", subjectOccupancyId };
}

describe("computeAcceptedPhotoCounts — SHARED rooms are a household aggregate", () => {
  const kitchen: RoomForCount = { id: "r-kitchen", propertyRoomId: "pr-kitchen", scope: "SHARED" };
  const bathroom: RoomForCount = { id: "r-bath", propertyRoomId: "pr-bath", scope: "SHARED" };

  it("counts every authorised participant's accepted photos, regardless of who captured them", () => {
    // Three shared photos in the kitchen (the row carries no uploader — the count
    // is the household's, not the viewer's), none in the bathroom.
    const rows = [shared("r-kitchen"), shared("r-kitchen"), shared("r-kitchen")];
    const counts = computeAcceptedPhotoCounts(rows, [kitchen, bathroom], VIEWER, [], WINDOW);
    expect(counts.get("r-kitchen")).toBe(3);
    expect(counts.get("r-bath")).toBe(0);
  });

  it("a SHARED room with no accepted photos is 0 (a real zero), never null", () => {
    const counts = computeAcceptedPhotoCounts([], [kitchen], VIEWER, [], WINDOW);
    expect(counts.get("r-kitchen")).toBe(0);
  });

  it("does not count another room's photos into this one", () => {
    const rows = [shared("r-kitchen"), shared("r-bath")];
    const counts = computeAcceptedPhotoCounts(rows, [kitchen, bathroom], VIEWER, [], WINDOW);
    expect(counts.get("r-kitchen")).toBe(1);
    expect(counts.get("r-bath")).toBe(1);
  });
});

describe("computeAcceptedPhotoCounts — PRIVATE rooms disclose only to the assigned occupant", () => {
  const mine: RoomForCount = { id: "r-mine", propertyRoomId: "pr-mine", scope: "PRIVATE" };
  const theirs: RoomForCount = { id: "r-theirs", propertyRoomId: "pr-theirs", scope: "PRIVATE" };

  // The viewer is assigned pr-mine over the window; a housemate holds pr-theirs.
  const assignments: RoomAssignmentRef[] = [
    { roomId: "pr-mine", propertyOccupancyId: "occ-viewer", startsOn: "2026-08-01", endsOn: null },
    { roomId: "pr-theirs", propertyOccupancyId: "occ-mate", startsOn: "2026-08-01", endsOn: null },
  ];

  it("returns the viewer's own count for THEIR private room", () => {
    const rows = [priv("r-mine", "occ-viewer"), priv("r-mine", "occ-viewer")];
    const counts = computeAcceptedPhotoCounts(rows, [mine], VIEWER, assignments, WINDOW);
    expect(counts.get("r-mine")).toBe(2);
  });

  it("returns NULL (not 0) for a housemate's private room — non-disclosure", () => {
    // The housemate has two photos in their own room; the viewer must see null,
    // never '0 photos', which would itself disclose the room's state.
    const rows = [priv("r-theirs", "occ-mate"), priv("r-theirs", "occ-mate")];
    const counts = computeAcceptedPhotoCounts(rows, [theirs], VIEWER, assignments, WINDOW);
    expect(counts.get("r-theirs")).toBeNull();
  });

  it("a viewer's own private room with no photos is 0, not null", () => {
    const counts = computeAcceptedPhotoCounts([], [mine], VIEWER, assignments, WINDOW);
    expect(counts.get("r-mine")).toBe(0);
  });

  it("an UNASSIGNED private room is null for everyone (no assignment overlaps)", () => {
    const spare: RoomForCount = { id: "r-spare", propertyRoomId: "pr-spare", scope: "PRIVATE" };
    const counts = computeAcceptedPhotoCounts([], [spare], VIEWER, assignments, WINDOW);
    expect(counts.get("r-spare")).toBeNull();
  });

  it("an assignment that does NOT overlap the window does not disclose the count", () => {
    // The viewer held pr-mine, but that assignment ended in July — before the
    // September window. Temporal overlap is the whole point: no overlap, no count.
    const endedBefore: RoomAssignmentRef[] = [
      { roomId: "pr-mine", propertyOccupancyId: "occ-viewer", startsOn: "2026-06-01", endsOn: "2026-07-31" },
    ];
    const rows = [priv("r-mine", "occ-viewer")];
    const counts = computeAcceptedPhotoCounts(rows, [mine], VIEWER, endedBefore, WINDOW);
    expect(counts.get("r-mine")).toBeNull();
  });

  it("counts ONLY the viewer's own subject rows in their private room", () => {
    // Defence in depth: even in the viewer's own room, only rows pinned to the
    // viewer's occupancy count. A stray row pinned to someone else is ignored.
    const rows = [priv("r-mine", "occ-viewer"), priv("r-mine", "occ-someone-else")];
    const counts = computeAcceptedPhotoCounts(rows, [mine], VIEWER, assignments, WINDOW);
    expect(counts.get("r-mine")).toBe(1);
  });
});
