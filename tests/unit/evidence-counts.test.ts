// The Move-In Hub's per-room accepted-photo count — the DISCLOSURE RULE, in
// isolation. The COUNT is aggregated in Postgres (accepted_photo_counts(),
// migration 0041); this module only decides who may see which per-room count, so
// the one-way disclosure decision (household for SHARED, assigned-occupant-only
// for PRIVATE) is pinned here.

import { describe, expect, it } from "vitest";
import {
  discloseAcceptedPhotoCounts,
  type RoomAcceptedCount,
  type RoomForCount,
} from "@/lib/property/evidence-counts";
import type { RoomAssignmentRef } from "@/lib/property/inspection-access";

// September window; an assignment that overlaps it, and one that ended before it.
const WINDOW = { windowStartsOn: "2026-09-01", windowEndsOn: "2026-09-14" };
const VIEWER = { occupancyId: "occ-viewer" };

function count(inspectionRoomId: string, acceptedPhotoCount: number): RoomAcceptedCount {
  return { inspectionRoomId, acceptedPhotoCount };
}

describe("discloseAcceptedPhotoCounts — SHARED rooms show the DB household aggregate", () => {
  const kitchen: RoomForCount = { id: "r-kitchen", propertyRoomId: "pr-kitchen", scope: "SHARED" };
  const bathroom: RoomForCount = { id: "r-bath", propertyRoomId: "pr-bath", scope: "SHARED" };

  it("shows the DB count for a shared room (the household aggregate)", () => {
    const counts = discloseAcceptedPhotoCounts([count("r-kitchen", 3)], [kitchen, bathroom], VIEWER, [], WINDOW);
    expect(counts.get("r-kitchen")).toBe(3);
    // A shared room the aggregate returned no row for is a real 0, never null.
    expect(counts.get("r-bath")).toBe(0);
  });

  it("does not read another room's count into this one", () => {
    const counts = discloseAcceptedPhotoCounts(
      [count("r-kitchen", 1), count("r-bath", 4)],
      [kitchen, bathroom],
      VIEWER,
      [],
      WINDOW,
    );
    expect(counts.get("r-kitchen")).toBe(1);
    expect(counts.get("r-bath")).toBe(4);
  });
});

describe("discloseAcceptedPhotoCounts — PRIVATE rooms disclose only to the assigned occupant", () => {
  const mine: RoomForCount = { id: "r-mine", propertyRoomId: "pr-mine", scope: "PRIVATE" };
  const theirs: RoomForCount = { id: "r-theirs", propertyRoomId: "pr-theirs", scope: "PRIVATE" };

  // The viewer is assigned pr-mine over the window; a housemate holds pr-theirs.
  const assignments: RoomAssignmentRef[] = [
    { roomId: "pr-mine", propertyOccupancyId: "occ-viewer", startsOn: "2026-08-01", endsOn: null },
    { roomId: "pr-theirs", propertyOccupancyId: "occ-mate", startsOn: "2026-08-01", endsOn: null },
  ];

  it("shows the viewer their OWN private room's count", () => {
    // The DB already scoped this count to the viewer's own subject.
    const counts = discloseAcceptedPhotoCounts([count("r-mine", 2)], [mine], VIEWER, assignments, WINDOW);
    expect(counts.get("r-mine")).toBe(2);
  });

  it("returns NULL (not 0) for a housemate's private room — non-disclosure, even if a count is present", () => {
    // Defence in depth: the DB subject-scopes the count so `theirs` would not be
    // returned at all, but even if it were, the caller must not disclose a room the
    // viewer is not assigned — null, never '0 photos'.
    const counts = discloseAcceptedPhotoCounts([count("r-theirs", 2)], [theirs], VIEWER, assignments, WINDOW);
    expect(counts.get("r-theirs")).toBeNull();
  });

  it("a viewer's own private room with no photos is 0, not null", () => {
    const counts = discloseAcceptedPhotoCounts([], [mine], VIEWER, assignments, WINDOW);
    expect(counts.get("r-mine")).toBe(0);
  });

  it("an UNASSIGNED private room is null for everyone (no assignment overlaps)", () => {
    const spare: RoomForCount = { id: "r-spare", propertyRoomId: "pr-spare", scope: "PRIVATE" };
    const counts = discloseAcceptedPhotoCounts([], [spare], VIEWER, assignments, WINDOW);
    expect(counts.get("r-spare")).toBeNull();
  });

  it("an assignment that does NOT overlap the window does not disclose the count", () => {
    // The viewer held pr-mine, but that assignment ended in July — before the
    // September window. Temporal overlap is the whole point: no overlap, no count.
    const endedBefore: RoomAssignmentRef[] = [
      { roomId: "pr-mine", propertyOccupancyId: "occ-viewer", startsOn: "2026-06-01", endsOn: "2026-07-31" },
    ];
    const counts = discloseAcceptedPhotoCounts([count("r-mine", 3)], [mine], VIEWER, endedBefore, WINDOW);
    expect(counts.get("r-mine")).toBeNull();
  });
});
