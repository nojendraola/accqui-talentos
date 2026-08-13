// Inspection access — the temporal rules, and the HMO shapes.
//
// The two things this file exists to prove:
//   1. Joining a property later never backdates access to an earlier inspection.
//   2. A room-by-room HMO — three occupants, THREE different tenancies, one
//      property — collaborates on ONE inspection. Nothing here compares tenancy.

import { describe, expect, it } from "vitest";
import {
  canClaimInspectionRoom,
  canManageInspection,
  canUpdateInspectionRoom,
  canParticipateInInspection,
  canViewInspectionSetup,
  isOccupancyAssignedToPrivateRoomAtInspection,
  occupancyOverlapsInspection,
  type InspectionRef,
  type OccupancyRef,
  type ParticipantRef,
  type RoomAssignmentRef,
} from "@/lib/property/inspection-access";

const PROPERTY = "prop-1";
const OTHER_PROPERTY = "prop-2";

// The September Move-In: 1 Sep 2026 → 14 Sep 2026 (inclusive last day).
const INSPECTION: InspectionRef = {
  id: "insp-1",
  propertyId: PROPERTY,
  status: "IN_PROGRESS",
  windowStartsOn: "2026-09-01",
  windowEndsOn: "2026-09-14",
};

function occ(
  id: string,
  startsOn: string,
  endsOn: string | null = null,
  over: Partial<OccupancyRef> = {},
): OccupancyRef {
  return {
    id,
    propertyId: PROPERTY,
    status: "ACTIVE",
    startsOn,
    endsOn,
    ...over,
  };
}

const participant = (over: Partial<ParticipantRef> = {}): ParticipantRef => ({
  id: "part-1",
  inspectionId: INSPECTION.id,
  propertyOccupancyId: "occ-1",
  role: "CONTRIBUTOR",
  status: "ACTIVE",
  ...over,
});

describe("THE TEMPORAL RULE — joining later never backdates access", () => {
  // Sarah and Ola: from 1 Sep 2026. Adam: from 1 Jan 2027.
  const sarah = occ("occ-sarah", "2026-09-01");
  const adam = occ("occ-adam", "2027-01-01");

  it("Sarah overlaps the September inspection", () => {
    expect(occupancyOverlapsInspection(sarah, INSPECTION)).toBe(true);
    expect(canParticipateInInspection(sarah, INSPECTION).ok).toBe(true);
  });

  it("ADAM CANNOT JOIN the September inspection — the headline assertion", () => {
    // He genuinely lives at the property, and he genuinely overlaps Sarah.
    // Neither fact is sufficient: his occupancy does not overlap the WINDOW.
    expect(occupancyOverlapsInspection(adam, INSPECTION)).toBe(false);
    const out = canParticipateInInspection(adam, INSPECTION);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("NO_TEMPORAL_OVERLAP");
  });

  it("Adam cannot even VIEW the September inspection setup", () => {
    expect(canViewInspectionSetup(adam, INSPECTION)).toBe(false);
    expect(canViewInspectionSetup(sarah, INSPECTION)).toBe(true);
  });

  it("an occupancy ending before the window opens does not overlap", () => {
    const departed = occ("occ-old", "2025-01-01", "2026-08-31");
    expect(occupancyOverlapsInspection(departed, INSPECTION)).toBe(false);
  });

  it("an occupancy ending ON the window's first day DOES overlap", () => {
    const leaving = occ("occ-leaving", "2025-01-01", "2026-09-01");
    expect(occupancyOverlapsInspection(leaving, INSPECTION)).toBe(true);
  });

  it("an occupancy starting on the window's last covered day DOES overlap", () => {
    expect(occupancyOverlapsInspection(occ("x", "2026-09-14"), INSPECTION)).toBe(true);
  });

  it("an occupancy starting the day AFTER the window does not overlap", () => {
    expect(occupancyOverlapsInspection(occ("x", "2026-09-15"), INSPECTION)).toBe(false);
  });

  it("a FORMER occupant who was there keeps access to the record they made", () => {
    const former = occ("occ-former", "2026-09-01", "2026-10-31", { status: "ENDED" });
    expect(canParticipateInInspection(former, INSPECTION).ok).toBe(true);
    expect(canViewInspectionSetup(former, INSPECTION)).toBe(true);
  });

  it("PENDING and REVOKED occupancies get nothing", () => {
    for (const status of ["PENDING", "REVOKED"] as const) {
      const o = occ("occ-x", "2026-09-01", null, { status });
      expect(canViewInspectionSetup(o, INSPECTION)).toBe(false);
      const out = canParticipateInInspection(o, INSPECTION);
      expect(out.ok).toBe(false);
      if (!out.ok) expect(out.code).toBe("OCCUPANCY_NOT_READABLE");
    }
  });

  it("a cross-property occupancy is refused", () => {
    const outsider = occ("occ-out", "2026-09-01", null, { propertyId: OTHER_PROPERTY });
    const out = canParticipateInInspection(outsider, INSPECTION);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("WRONG_PROPERTY");
  });

  it("a finished inspection takes no new participants", () => {
    for (const status of ["COMPLETED", "CANCELLED"] as const) {
      const out = canParticipateInInspection(occ("occ-s", "2026-09-01"), {
        ...INSPECTION,
        status,
      });
      expect(out.ok).toBe(false);
      if (!out.ok) expect(out.code).toBe("INSPECTION_CLOSED");
    }
  });

  it("back-to-back occupancies do not both reach one inspection", () => {
    const leaver = occ("occ-a", "2025-09-01", "2026-08-31");
    const arriver = occ("occ-b", "2026-09-01");
    expect(occupancyOverlapsInspection(leaver, INSPECTION)).toBe(false);
    expect(occupancyOverlapsInspection(arriver, INSPECTION)).toBe(true);
  });
});

describe("HMO COLLABORATION — tenancy is never the boundary", () => {
  // Both shapes below use the SAME assertions, because the model must not care
  // which one it is looking at. Note there is no tenancyId anywhere in
  // OccupancyRef: the type makes tenancy-based filtering unexpressible.
  const ola = occ("occ-ola", "2026-09-01");
  const sarah = occ("occ-sarah", "2026-09-01");
  const adam = occ("occ-adam", "2026-09-01");

  it("CASE A — joint tenancy: one tenancy, three occupants, one inspection", () => {
    for (const o of [ola, sarah, adam]) {
      expect(canParticipateInInspection(o, INSPECTION).ok).toBe(true);
      expect(canViewInspectionSetup(o, INSPECTION)).toBe(true);
    }
  });

  it("CASE B — room-by-room HMO: THREE tenancies, three occupants, ONE inspection", () => {
    // In the live schema these three carry tenancy_id T1/T2/T3. The decision
    // inputs are property + period + status, so the answer is identical to the
    // joint-tenancy case — which is precisely the point of the design.
    for (const o of [ola, sarah, adam]) {
      expect(canParticipateInInspection(o, INSPECTION).ok).toBe(true);
      expect(canViewInspectionSetup(o, INSPECTION)).toBe(true);
    }
  });

  it("an occupant with NO tenancy at all still participates", () => {
    // A permitted occupant, not named on any agreement. tenancy_id is null.
    expect(canParticipateInInspection(occ("occ-priya", "2026-09-05"), INSPECTION).ok).toBe(true);
  });
});

describe("PRIVATE ROOM assignment — temporal, not 'who has it now'", () => {
  const ROOM = "room-bed1";
  const OLA = "occ-ola";
  const SARAH = "occ-sarah";

  const assignment = (
    occupancyId: string,
    startsOn: string,
    endsOn: string | null,
    roomId = ROOM,
  ): RoomAssignmentRef => ({ roomId, propertyOccupancyId: occupancyId, startsOn, endsOn });

  it("the correct occupant, assigned across the window, qualifies", () => {
    expect(
      isOccupancyAssignedToPrivateRoomAtInspection(
        OLA, ROOM, [assignment(OLA, "2026-09-01", null)], INSPECTION,
      ),
    ).toBe(true);
  });

  it("the WRONG occupant does not qualify — Sarah cannot take Ola's bedroom", () => {
    expect(
      isOccupancyAssignedToPrivateRoomAtInspection(
        SARAH, ROOM, [assignment(OLA, "2026-09-01", null)], INSPECTION,
      ),
    ).toBe(false);
  });

  it("an assignment that ENDED before the window does not qualify", () => {
    expect(
      isOccupancyAssignedToPrivateRoomAtInspection(
        OLA, ROOM, [assignment(OLA, "2025-01-01", "2026-08-31")], INSPECTION,
      ),
    ).toBe(false);
  });

  it("an assignment that STARTS after the window does not qualify", () => {
    // The crucial one: a room changing hands must NOT reach back into a
    // running or historical inspection.
    expect(
      isOccupancyAssignedToPrivateRoomAtInspection(
        SARAH, ROOM, [assignment(SARAH, "2026-09-15", null)], INSPECTION,
      ),
    ).toBe(false);
  });

  it("BACK-TO-BACK room assignments: only the overlapping one qualifies", () => {
    const assignments = [
      assignment(OLA, "2025-09-01", "2026-08-31"),   // ended before
      assignment(SARAH, "2026-09-01", null),          // covers the window
    ];
    expect(isOccupancyAssignedToPrivateRoomAtInspection(OLA, ROOM, assignments, INSPECTION)).toBe(false);
    expect(isOccupancyAssignedToPrivateRoomAtInspection(SARAH, ROOM, assignments, INSPECTION)).toBe(true);
  });

  it("an assignment for a DIFFERENT room does not qualify", () => {
    expect(
      isOccupancyAssignedToPrivateRoomAtInspection(
        OLA, ROOM, [assignment(OLA, "2026-09-01", null, "room-bed2")], INSPECTION,
      ),
    ).toBe(false);
  });

  it("no assignments at all means nobody qualifies", () => {
    expect(isOccupancyAssignedToPrivateRoomAtInspection(OLA, ROOM, [], INSPECTION)).toBe(false);
  });
});

describe("canClaimInspectionRoom", () => {
  const ROOM = "room-bed1";
  const base = {
    propertyRoomId: ROOM,
    participant: participant(),
    occupancyId: "occ-1",
    inspection: INSPECTION,
  };

  it("allows any active participant to claim a SHARED room", () => {
    expect(
      canClaimInspectionRoom({ ...base, roomScope: "SHARED", assignments: [] }).ok,
    ).toBe(true);
  });

  it("REFUSES a PRIVATE room to a non-assigned participant", () => {
    const out = canClaimInspectionRoom({ ...base, roomScope: "PRIVATE", assignments: [] });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("NO_TEMPORAL_OVERLAP");
  });

  it("allows a PRIVATE room to its temporally assigned participant", () => {
    expect(
      canClaimInspectionRoom({
        ...base,
        roomScope: "PRIVATE",
        assignments: [
          { roomId: ROOM, propertyOccupancyId: "occ-1", startsOn: "2026-09-01", endsOn: null },
        ],
      }).ok,
    ).toBe(true);
  });

  it("REFUSES a non-participant", () => {
    const out = canClaimInspectionRoom({ ...base, roomScope: "SHARED", assignments: [], participant: null });
    expect(out.ok).toBe(false);
  });

  it("REFUSES a REVOKED or LEFT participant", () => {
    for (const status of ["REVOKED", "LEFT"] as const) {
      const out = canClaimInspectionRoom({
        ...base, roomScope: "SHARED", assignments: [], participant: participant({ status }),
      });
      expect(out.ok).toBe(false);
    }
  });

  it("REFUSES room work unless the inspection is IN_PROGRESS", () => {
    for (const status of ["DRAFT", "READY", "REVIEW", "COMPLETED", "CANCELLED"] as const) {
      const out = canClaimInspectionRoom({
        ...base, roomScope: "SHARED", assignments: [], inspection: { ...INSPECTION, status },
      });
      expect(out.ok).toBe(false);
      if (!out.ok) expect(out.code).toBe("INSPECTION_CLOSED");
    }
  });
});

describe("management authority", () => {
  it("only an ACTIVE LEAD manages", () => {
    expect(canManageInspection(participant({ role: "LEAD", status: "ACTIVE" }))).toBe(true);
    expect(canManageInspection(participant({ role: "CONTRIBUTOR", status: "ACTIVE" }))).toBe(false);
    expect(canManageInspection(participant({ role: "LEAD", status: "REVOKED" }))).toBe(false);
    expect(canManageInspection(null)).toBe(false);
  });
});

describe("canUpdateInspectionRoom — the unclaimed-private-room hole", () => {
  // REGRESSION. setInspectionRoomStatus originally checked only "is this room
  // held by someone else?". An UNCLAIMED private room has no holder, so Sarah
  // could mark Ola's bedroom COMPLETE, or SKIPPED with a reason attached to a
  // room she was never entitled to touch. The database cannot catch it: a status
  // change sets no assignee, so the claim trigger has nothing to inspect.
  const ROOM = "room-bed1";
  const OLAS_BEDROOM = [
    { roomId: ROOM, propertyOccupancyId: "occ-ola", startsOn: "2026-09-01", endsOn: null },
  ];

  const ctx = (occupancyId: string, roomScope: "SHARED" | "PRIVATE") => ({
    roomScope,
    propertyRoomId: ROOM,
    participant: participant({ propertyOccupancyId: occupancyId }),
    occupancyId,
    assignments: OLAS_BEDROOM,
    inspection: INSPECTION,
  });

  it("REFUSES Sarah updating Ola's unclaimed private bedroom", () => {
    const out = canUpdateInspectionRoom(ctx("occ-sarah", "PRIVATE"));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("NO_TEMPORAL_OVERLAP");
  });

  it("allows Ola to update her own private bedroom", () => {
    expect(canUpdateInspectionRoom(ctx("occ-ola", "PRIVATE")).ok).toBe(true);
  });

  it("allows any participant to update a SHARED room", () => {
    expect(canUpdateInspectionRoom(ctx("occ-sarah", "SHARED")).ok).toBe(true);
  });

  it("stays identical to the claim rule so the two cannot drift", () => {
    for (const scope of ["SHARED", "PRIVATE"] as const) {
      for (const occ of ["occ-ola", "occ-sarah"]) {
        expect(canUpdateInspectionRoom(ctx(occ, scope)).ok).toBe(
          canClaimInspectionRoom(ctx(occ, scope)).ok,
        );
      }
    }
  });
});
