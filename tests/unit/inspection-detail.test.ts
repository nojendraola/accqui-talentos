// The `/v1/inspections/{id}` read model — `getInspectionDetailForUser` — with
// the two I/O seams mocked (the service-role client and property authority) and
// EVERYTHING else running for real: the temporal gate, the fail-closed enum
// guards, the deterministic ordering and the projection itself.
//
// The pure temporal predicates are proven exhaustively in
// inspection-access.test.ts; here they are exercised end to end through the
// reader so the WIRE contract — what actually reaches a native client — is
// pinned. The database and RLS are NOT under test (Vitest cannot reach them);
// the in-code checks the reader performs before touching the service role ARE.
//
// The same file also pins the WEB projection's private-room LABELS, because that
// logic moved verbatim out of a "use server" file and a silent regression there
// would mislabel a housemate's bedroom.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadSpec } from "../../scripts/check-openapi-drift.mjs";

// Hoisted so the mock factories (lifted above imports) can close over them.
const { adminState, authorityState } = vi.hoisted(() => ({
  adminState: {
    spec: {} as {
      inspection?: { data: unknown; error?: unknown };
      viewerParticipant?: { data: unknown; error?: unknown };
      participants?: { data: unknown; error?: unknown };
      rooms?: { data: unknown; error?: unknown };
      property?: { data: unknown; error?: unknown };
      assignments?: { data: unknown; error?: unknown };
      photoCounts?: { data: unknown; error?: unknown };
    },
    rpcCalls: 0,
  },
  authorityState: {
    result: null as unknown,
  },
}));

// A chainable fake of the supabase-js query builder. `.select`/`.eq` chain;
// `.maybeSingle()` and `.order()` are terminal Promises; a bare awaited builder
// (`await db.from(t).select().eq(...)`) resolves through `then`. Which fixture a
// read gets is chosen by (table, terminal) — the same table read two ways (a
// single viewer participant vs the ordered list) is disambiguated by the method.
vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      const spec = adminState.spec;
      const list = () => {
        if (table === "inspection_rooms") return spec.rooms ?? { data: [], error: null };
        if (table === "room_occupancy_assignments")
          return spec.assignments ?? { data: [], error: null };
        return { data: [], error: null };
      };
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        order: () => Promise.resolve(spec.participants ?? { data: [], error: null }),
        maybeSingle: () =>
          Promise.resolve(
            table === "property_inspections"
              ? (spec.inspection ?? { data: null, error: null })
              : table === "properties"
                ? (spec.property ?? { data: null, error: null })
                : (spec.viewerParticipant ?? { data: null, error: null }),
          ),
        then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
          Promise.resolve(list()).then(res, rej),
      };
      return builder;
    },
    // accepted_photo_counts() is a Postgres grouped aggregate (migration 0041).
    // The mock returns the pre-grouped rows the function would — already
    // media_type='PHOTO' AND status='READY', and viewer-scoped for private rooms —
    // and counts calls, so a test can prove the read is ONE query, not N per room.
    // The PHOTO/READY (and no-VIDEO) exclusion itself lives in the function's WHERE
    // clause and is a DB-level guarantee verified by the migration + review, not
    // Vitest — the same way RLS is not Vitest-reachable (AGENTS.md).
    rpc: (fnName: string) => {
      if (fnName === "accepted_photo_counts") {
        adminState.rpcCalls += 1;
        return Promise.resolve(adminState.spec.photoCounts ?? { data: [], error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  }),
}));

vi.mock("@/lib/property/access", () => ({
  getPropertyAuthority: () => Promise.resolve(authorityState.result),
}));

import {
  getInspectionDetailForUser,
  getInspectionViewForUser,
} from "@/lib/property/inspection-view";

// ── Fixtures ────────────────────────────────────────────────────────────────

const PROPERTY = "11111111-1111-1111-1111-111111111111";
const INSPECTION_ID = "22222222-2222-2222-2222-222222222222";

// The September Move-In: window 1 Sep → 14 Sep 2026 (windowEndsOn is end-1ms).
const WINDOW_STARTS = "2026-09-01T00:00:00.000Z";
const WINDOW_ENDS = "2026-09-15T00:00:00.000Z";

function inspectionRow(over: Record<string, unknown> = {}) {
  return {
    id: INSPECTION_ID,
    property_id: PROPERTY,
    inspection_type: "MOVE_IN",
    status: "IN_PROGRESS",
    inspection_contract_version: 1,
    window_starts_at: WINDOW_STARTS,
    window_ends_at: WINDOW_ENDS,
    started_at: "2026-09-02T09:00:00.000Z",
    completed_at: null,
    cancelled_at: null,
    created_by_occupancy_id: "occ-lead",
    created_at: WINDOW_STARTS,
    updated_at: WINDOW_STARTS,
    ...over,
  };
}

/** Authority for an occupant whose period OVERLAPS the window. */
function overlappingAuthority(occupancyId: string, over: Record<string, unknown> = {}) {
  return {
    occupancy: {
      id: occupancyId,
      property_id: PROPERTY,
      status: "ACTIVE",
      starts_on: "2026-08-01",
      ends_on: null,
      ...over,
    },
    canRead: true,
    canManage: false,
  };
}

function participantRow(over: Record<string, unknown> = {}) {
  return {
    id: "part-lead",
    inspection_id: INSPECTION_ID,
    property_id: PROPERTY,
    property_occupancy_id: "occ-lead",
    role: "LEAD",
    status: "ACTIVE",
    joined_at: "2026-09-01T10:00:00.000Z",
    left_at: null,
    submitted_at: null,
    created_at: WINDOW_STARTS,
    updated_at: WINDOW_STARTS,
    ...over,
  };
}

function roomRow(over: Record<string, unknown> = {}) {
  return {
    id: "room-1",
    inspection_id: INSPECTION_ID,
    property_id: PROPERTY,
    property_room_id: "proom-1",
    display_name_snapshot: "Kitchen",
    room_type_snapshot: "kitchen",
    room_scope: "SHARED",
    status: "NOT_STARTED",
    assigned_participant_id: null,
    claim_expires_at: null,
    claimed_at: null,
    completed_at: null,
    skip_reason: null,
    skip_accepted_at: null,
    skip_accepted_by_participant_id: null,
    skipped_at: null,
    skipped_by_participant_id: null,
    started_at: null,
    created_at: WINDOW_STARTS,
    updated_at: WINDOW_STARTS,
    ...over,
  };
}

beforeEach(() => {
  adminState.spec = {};
  adminState.rpcCalls = 0;
  authorityState.result = null;
});

// ── The wire read: getInspectionDetailForUser ───────────────────────────────

describe("getInspectionDetailForUser — who may read it", () => {
  it("a LEAD participant reads the record, with viewerParticipantId set to their participant", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow()], error: null },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.id).toBe(INSPECTION_ID);
    expect(out.data.propertyId).toBe(PROPERTY);
    expect(out.data.inspectionType).toBe("MOVE_IN");
    expect(out.data.status).toBe("IN_PROGRESS");
    expect(out.data.inspectionContractVersion).toBe(1);
    expect(out.data.windowStartsAt).toBe(WINDOW_STARTS);
    expect(out.data.windowEndsAt).toBe(WINDOW_ENDS);
    expect(out.data.startedAt).toBe("2026-09-02T09:00:00.000Z");
    expect(out.data.completedAt).toBeNull();
    expect(out.data.cancelledAt).toBeNull();
    expect(out.data.viewerParticipantId).toBe("part-lead");
    expect(out.data.participants).toEqual([
      {
        id: "part-lead",
        inspectionId: INSPECTION_ID,
        occupancyId: "occ-lead",
        role: "LEAD",
        status: "ACTIVE",
      },
    ]);
  });

  it("an eligible OVERLAPPING occupant who is NOT a participant still reads it, viewerParticipantId null", async () => {
    // A housemate who overlaps the window but hasn't joined the inspection.
    authorityState.result = overlappingAuthority("occ-housemate");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: null, error: null }, // no participant row for them
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow()], error: null },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-housemate");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.viewerParticipantId).toBeNull();
  });

  it("a STRANGER (no occupancy) gets NOT_FOUND, never an existence oracle", async () => {
    authorityState.result = { occupancy: null, canRead: false, canManage: false };
    adminState.spec = { inspection: { data: inspectionRow(), error: null } };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-stranger");

    expect(out).toEqual({ ok: false, reason: "NOT_FOUND" });
  });

  it("a same-property occupant whose period does NOT overlap the window gets NOT_FOUND", async () => {
    // Arrived October — after the September window closed. The REAL temporal
    // gate (canViewInspectionSetup) rejects; property membership is not enough.
    authorityState.result = overlappingAuthority("occ-late", { starts_on: "2026-10-01" });
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: null, error: null },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-late");

    expect(out).toEqual({ ok: false, reason: "NOT_FOUND" });
  });

  it("a missing inspection is NOT_FOUND", async () => {
    adminState.spec = { inspection: { data: null, error: null } };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-x");

    expect(out).toEqual({ ok: false, reason: "NOT_FOUND" });
  });

  it("a CLOSED (CANCELLED) inspection is still readable by an overlapping occupant", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: {
        data: inspectionRow({
          status: "CANCELLED",
          cancelled_at: "2026-09-10T12:00:00.000Z",
        }),
        error: null,
      },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow()], error: null },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.status).toBe("CANCELLED");
    expect(out.data.cancelledAt).toBe("2026-09-10T12:00:00.000Z");
  });
});

describe("getInspectionDetailForUser — a query fault is 'we broke', not 'not there'", () => {
  it("a database error on the inspection read is READ_FAILED, never NOT_FOUND", async () => {
    adminState.spec = { inspection: { data: null, error: { message: "db down" } } };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-x");

    expect(out).toEqual({ ok: false, reason: "READ_FAILED" });
  });

  it("a database error on the rooms read is READ_FAILED", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: { data: null, error: { message: "rooms read failed" } },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out).toEqual({ ok: false, reason: "READ_FAILED" });
  });
});

describe("getInspectionDetailForUser — fail closed on the closed wire enums", () => {
  it("an unclassifiable inspection status refuses the whole read (READ_FAILED)", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow({ status: "GOBBLEDYGOOK" }), error: null },
      viewerParticipant: { data: participantRow(), error: null },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out).toEqual({ ok: false, reason: "READ_FAILED" });
  });

  it("a room whose snapshot scope is not a known enum is OMITTED, never guessed", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: {
        data: [
          roomRow({ id: "room-ok", room_scope: "SHARED", display_name_snapshot: "Kitchen" }),
          roomRow({ id: "room-bad", room_scope: "MYSTERY", display_name_snapshot: "???" }),
        ],
        error: null,
      },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.rooms.map((r) => r.id)).toEqual(["room-ok"]);
  });

  it("a room whose snapshot room_type is not a known enum is OMITTED too, never guessed", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: {
        data: [
          roomRow({ id: "room-ok", room_type_snapshot: "kitchen" }),
          roomRow({ id: "room-bad", room_type_snapshot: "TARDIS" }),
        ],
        error: null,
      },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.rooms.map((r) => r.id)).toEqual(["room-ok"]);
  });
});

describe("getInspectionDetailForUser — deterministic room ordering", () => {
  it("orders SHARED rooms before PRIVATE, then by displayName", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: {
        data: [
          roomRow({ id: "r-bathroom", room_scope: "SHARED", display_name_snapshot: "Bathroom", room_type_snapshot: "bathroom" }),
          roomRow({ id: "r-box", room_scope: "PRIVATE", display_name_snapshot: "Box room", room_type_snapshot: "bedroom" }),
          roomRow({ id: "r-attic", room_scope: "PRIVATE", display_name_snapshot: "Attic", room_type_snapshot: "bedroom" }),
          roomRow({ id: "r-kitchen", room_scope: "SHARED", display_name_snapshot: "Kitchen", room_type_snapshot: "kitchen" }),
        ],
        error: null,
      },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // SHARED first (Bathroom < Kitchen), then PRIVATE (Attic < Box room).
    expect(out.data.rooms.map((r) => r.id)).toEqual([
      "r-bathroom",
      "r-kitchen",
      "r-attic",
      "r-box",
    ]);
  });
});

describe("getInspectionDetailForUser — no cross-occupant / cross-property leakage", () => {
  it("the wire body carries ONLY the approved fields — no address, occupant names, coordinates, or 'mine' labels", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: {
        data: [roomRow({ room_scope: "PRIVATE", room_type_snapshot: "bedroom", assigned_participant_id: "part-other" })],
        error: null,
      },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(Object.keys(out.data).sort()).toEqual(
      [
        "cancelledAt",
        "completedAt",
        "id",
        "inspectionContractVersion",
        "inspectionType",
        "participants",
        "propertyId",
        "rooms",
        "startedAt",
        "status",
        "viewerParticipantId",
        "windowEndsAt",
        "windowStartsAt",
      ].sort(),
    );
    // A private room names its scope and its holder (a participant id), but NEVER
    // who the occupant IS, nor a server-computed "mine" — that matching is the
    // client's job, and is where the boundary is easiest to get wrong.
    const room = out.data.rooms[0];
    expect(Object.keys(room).sort()).toEqual(
      [
        "acceptedPhotoCount",
        "assignedParticipantId",
        "claimExpiresAt",
        "displayName",
        "id",
        "inspectionId",
        "propertyRoomId",
        "roomScope",
        "roomType",
        "skipReason",
        "status",
      ].sort(),
    );
    expect(room).not.toHaveProperty("isYours");
    expect(room).not.toHaveProperty("assignedOccupantLabel");
    const participant = out.data.participants[0];
    expect(Object.keys(participant).sort()).toEqual(
      ["id", "inspectionId", "occupancyId", "role", "status"].sort(),
    );
    expect(participant).not.toHaveProperty("isYou");
  });
});

describe("getInspectionDetailForUser — the body agrees with the OpenAPI schema", () => {
  it("the projected object has exactly the fields InspectionDetail declares", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow({ room_scope: "PRIVATE", room_type_snapshot: "bedroom" })], error: null },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");
    expect(out.ok).toBe(true);
    if (!out.ok) return;

    const spec = loadSpec() as {
      components: { schemas: Record<string, { required?: string[] }> };
    };
    const schemas = spec.components.schemas;

    // `required` on these schemas lists EVERY field (the reader never omits an
    // optional), so the wire object's key set must equal the schema's exactly —
    // a field in one but not the other is precisely the drift this asserts away.
    expect(Object.keys(out.data).sort()).toEqual(
      [...(schemas.InspectionDetail.required ?? [])].sort(),
    );
    expect(Object.keys(out.data.rooms[0]).sort()).toEqual(
      [...(schemas.InspectionRoom.required ?? [])].sort(),
    );
    expect(Object.keys(out.data.participants[0]).sort()).toEqual(
      [...(schemas.InspectionParticipant.required ?? [])].sort(),
    );
  });
});

// ── The wire read: per-room accepted-photo count (household / private rule) ──
// The disclosure RULE is proven exhaustively in evidence-counts.test.ts; here it
// is exercised end to end through the reader so the WIRE field is pinned. The
// mock ignores the DB filters, so these fixtures ARE already the accepted
// (media_type=PHOTO, status=READY) rows — the reader's job under test is scoping
// and read-safety, not the SQL predicate.

describe("getInspectionDetailForUser — acceptedPhotoCount", () => {
  it("a SHARED room carries the HOUSEHOLD aggregate, whoever captured the photos", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow({ id: "room-1", room_scope: "SHARED" })], error: null },
      photoCounts: { data: [{ inspection_room_id: "room-1", accepted_photo_count: 3 }], error: null },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.rooms[0].acceptedPhotoCount).toBe(3);
    // ONE aggregate call for the whole inspection — never a per-room query.
    expect(adminState.rpcCalls).toBe(1);
  });

  it("uses ONE aggregate call for a MANY-room inspection — no N+1, no per-room query", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: {
        data: [
          roomRow({ id: "r1", room_scope: "SHARED", display_name_snapshot: "Kitchen", room_type_snapshot: "kitchen" }),
          roomRow({ id: "r2", room_scope: "SHARED", display_name_snapshot: "Bathroom", room_type_snapshot: "bathroom" }),
          roomRow({ id: "r3", room_scope: "SHARED", display_name_snapshot: "Hall", room_type_snapshot: "bedroom" }),
        ],
        error: null,
      },
      photoCounts: {
        data: [
          { inspection_room_id: "r1", accepted_photo_count: 5 },
          { inspection_room_id: "r3", accepted_photo_count: 2 },
        ],
        error: null,
      },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // Three rooms, still ONE aggregate call — the count is a single grouped query.
    expect(adminState.rpcCalls).toBe(1);
    const byId = Object.fromEntries(out.data.rooms.map((r) => [r.id, r]));
    expect(byId.r1.acceptedPhotoCount).toBe(5);
    expect(byId.r3.acceptedPhotoCount).toBe(2);
    // A shared room with no aggregate row is a real 0.
    expect(byId.r2.acceptedPhotoCount).toBe(0);
  });

  it("a PRIVATE room reports the viewer's own count, and NULL for a housemate's room", async () => {
    // occ-lead is the viewer. They hold pr-mine; occ-mate holds pr-theirs.
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: {
        data: [
          participantRow(),
          participantRow({ id: "part-mate", property_occupancy_id: "occ-mate", role: "CONTRIBUTOR" }),
        ],
        error: null,
      },
      rooms: {
        data: [
          roomRow({ id: "mine", property_room_id: "pr-mine", room_scope: "PRIVATE", room_type_snapshot: "bedroom", display_name_snapshot: "My room" }),
          roomRow({ id: "theirs", property_room_id: "pr-theirs", room_scope: "PRIVATE", room_type_snapshot: "bedroom", display_name_snapshot: "Their room" }),
        ],
        error: null,
      },
      assignments: {
        data: [
          { room_id: "pr-mine", property_occupancy_id: "occ-lead", starts_on: "2026-08-01", ends_on: null },
          { room_id: "pr-theirs", property_occupancy_id: "occ-mate", starts_on: "2026-08-01", ends_on: null },
        ],
        error: null,
      },
      // The aggregate is viewer-scoped for private rooms, so it returns only the
      // viewer's own room (mine); the housemate's room is not in the result at all.
      photoCounts: { data: [{ inspection_room_id: "mine", accepted_photo_count: 1 }], error: null },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const byId = Object.fromEntries(out.data.rooms.map((r) => [r.id, r]));
    expect(byId.mine.acceptedPhotoCount).toBe(1);
    // A housemate's private room is NOT disclosed — null, never '0 photos'.
    expect(byId.theirs.acceptedPhotoCount).toBeNull();
  });

  it("an overlapping occupant who is NOT a participant STILL sees the shared count — audience is occupancy-overlap, not participation", async () => {
    // The approved audience is anyone whose occupancy overlaps the window (the
    // same audience that already sees the room + its status), NOT only
    // participants. A housemate who reaches the Hub via the IN_PROGRESS entry
    // state before formally joining must see the household count. Pinning this
    // stops a future review re-narrowing it to participants-only; the BYTES stay
    // uploader-only, only the tally is shared.
    authorityState.result = overlappingAuthority("occ-housemate");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: null, error: null }, // overlaps, but not a participant
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow({ id: "room-1", room_scope: "SHARED" })], error: null },
      photoCounts: { data: [{ inspection_room_id: "room-1", accepted_photo_count: 2 }], error: null },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-housemate");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // Confirm the viewer really is a non-participant, and still receives the count.
    expect(out.data.viewerParticipantId).toBeNull();
    expect(out.data.rooms[0].acceptedPhotoCount).toBe(2);
  });

  it("a COMPLETE room still reports its own count — workflow completion is NOT evidence", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow({ id: "room-1", room_scope: "SHARED", status: "COMPLETE" })], error: null },
      photoCounts: { data: [], error: null },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // COMPLETE, yet zero accepted photos: the two facts are independent.
    expect(out.data.rooms[0].status).toBe("COMPLETE");
    expect(out.data.rooms[0].acceptedPhotoCount).toBe(0);
  });

  it("an aggregate (accepted_photo_counts) failure is READ_FAILED, never a silent 0", async () => {
    // Until migration 0041 lands the RPC errors; that, and any later aggregate
    // fault, must become READ_FAILED — never a fabricated "0 photos" per room.
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow()], error: null },
      photoCounts: { data: null, error: { message: "aggregate failed" } },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out).toEqual({ ok: false, reason: "READ_FAILED" });
  });

  it("a database error on the room-assignments read is READ_FAILED (the native count needs it)", async () => {
    // The native path did not read assignments before this slice; the private-room
    // disclosure rule now requires it, so its fault must surface like any other —
    // never a silent count computed against missing assignments.
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow()], error: null },
      assignments: { data: null, error: { message: "assignments read failed" } },
    };

    const out = await getInspectionDetailForUser(INSPECTION_ID, "user-lead");

    expect(out).toEqual({ ok: false, reason: "READ_FAILED" });
  });
});

// ── The web read: private-room LABELS preserved across the extraction ────────

describe("getInspectionViewForUser — private-room labels (moved verbatim, pinned here)", () => {
  it("labels the viewer's own private room 'Your room', a housemate's 'Taken', and an unassigned one null", async () => {
    // occ-lead is the viewer; occ-mate is a housemate. Each holds one private
    // room over the window; a third private room is assigned to nobody.
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      property: { data: { normalized_address: "12 Test Street" }, error: null },
      participants: {
        data: [
          participantRow({ id: "part-lead", property_occupancy_id: "occ-lead", role: "LEAD" }),
          participantRow({ id: "part-mate", property_occupancy_id: "occ-mate", role: "CONTRIBUTOR" }),
        ],
        error: null,
      },
      rooms: {
        data: [
          roomRow({ id: "mine", property_room_id: "pr-mine", room_scope: "PRIVATE", room_type_snapshot: "bedroom", display_name_snapshot: "My room" }),
          roomRow({ id: "theirs", property_room_id: "pr-theirs", room_scope: "PRIVATE", room_type_snapshot: "bedroom", display_name_snapshot: "Their room" }),
          roomRow({ id: "nobody", property_room_id: "pr-nobody", room_scope: "PRIVATE", room_type_snapshot: "bedroom", display_name_snapshot: "Spare room" }),
        ],
        error: null,
      },
      assignments: {
        data: [
          { room_id: "pr-mine", property_occupancy_id: "occ-lead", starts_on: "2026-08-01", ends_on: null },
          { room_id: "pr-theirs", property_occupancy_id: "occ-mate", starts_on: "2026-08-01", ends_on: null },
        ],
        error: null,
      },
    };

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-lead");

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const view = outcome.data;
    const byId = Object.fromEntries(view.rooms.map((r) => [r.id, r]));
    expect(byId.mine.isYours).toBe(true);
    expect(byId.mine.assignedOccupantLabel).toBe("Your room");
    expect(byId.theirs.isYours).toBe(false);
    expect(byId.theirs.assignedOccupantLabel).toBe("Taken");
    expect(byId.nobody.assignedOccupantLabel).toBeNull();
    // The web view DOES carry the address the wire deliberately withholds.
    expect(view.propertyAddress).toBe("12 Test Street");
  });

  it("carries the household accepted-photo count onto the web room view", async () => {
    // Symmetry with the native wire: the web projection binds the same count.
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      property: { data: { normalized_address: "12 Test Street" }, error: null },
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow({ id: "room-1", room_scope: "SHARED" })], error: null },
      assignments: { data: [], error: null },
      photoCounts: { data: [{ inspection_room_id: "room-1", accepted_photo_count: 2 }], error: null },
    };

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-lead");

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.data.rooms[0].acceptedPhotoCount).toBe(2);
  });
});

// ── The web read: a query fault is never a fabricated record ─────────────────
// The bug this closes: getInspectionViewForUser used to destructure only `data`
// on its property/participant/room/assignment reads, so a DB fault became an
// empty, 0%-progress inspection (a fabricated record), and an inspection-read
// fault became a 404. It now returns the SAME NOT_FOUND | READ_FAILED outcome as
// the native detail read, so web and native tell "not yours / not there" apart
// from "a read broke".

describe("getInspectionViewForUser — read-safety (NOT_FOUND vs READ_FAILED)", () => {
  function validSpec(over: Partial<typeof adminState.spec> = {}) {
    return {
      inspection: { data: inspectionRow(), error: null },
      viewerParticipant: { data: participantRow(), error: null },
      property: { data: { normalized_address: "12 Test Street" }, error: null },
      participants: { data: [participantRow()], error: null },
      rooms: { data: [roomRow()], error: null },
      assignments: { data: [], error: null },
      ...over,
    };
  }

  it("a ROOM-query failure is READ_FAILED, never an empty 0%-progress record", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = validSpec({ rooms: { data: null, error: { message: "rooms read failed" } } });

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-lead");

    expect(outcome).toEqual({ ok: false, reason: "READ_FAILED" });
  });

  it("a PARTICIPANT-query failure is READ_FAILED, never an empty roster with dropped labels", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = validSpec({ participants: { data: null, error: { message: "participants read failed" } } });

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-lead");

    expect(outcome).toEqual({ ok: false, reason: "READ_FAILED" });
  });

  it("a PROPERTY-query failure is READ_FAILED", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = validSpec({ property: { data: null, error: { message: "property read failed" } } });

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-lead");

    expect(outcome).toEqual({ ok: false, reason: "READ_FAILED" });
  });

  it("a ROOM-ASSIGNMENTS failure is READ_FAILED, never silently dropped private-room labels", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = validSpec({ assignments: { data: null, error: { message: "assignments read failed" } } });

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-lead");

    expect(outcome).toEqual({ ok: false, reason: "READ_FAILED" });
  });

  it("an ACCEPTED-PHOTO aggregate failure is READ_FAILED, never a silent 'no photos' for every room", async () => {
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = validSpec({ photoCounts: { data: null, error: { message: "aggregate failed" } } });

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-lead");

    expect(outcome).toEqual({ ok: false, reason: "READ_FAILED" });
  });

  it("an INSPECTION-read fault is READ_FAILED, NEVER a 404 (the 404-for-a-DB-fault bug)", async () => {
    adminState.spec = validSpec({ inspection: { data: null, error: { message: "inspection read failed" } } });

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-lead");

    expect(outcome).toEqual({ ok: false, reason: "READ_FAILED" });
  });

  it("a MISSING inspection is NOT_FOUND", async () => {
    adminState.spec = validSpec({ inspection: { data: null, error: null } });

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-lead");

    expect(outcome).toEqual({ ok: false, reason: "NOT_FOUND" });
  });

  it("ACCESS DENIAL (no overlapping occupancy) is NOT_FOUND, not an existence oracle", async () => {
    authorityState.result = { occupancy: null, canRead: false, canManage: false };
    adminState.spec = validSpec();

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-stranger");

    expect(outcome).toEqual({ ok: false, reason: "NOT_FOUND" });
  });

  it("a LEGITIMATE zero-room read is OK (empty rooms, 0%, not complete) — empty is not a fault", async () => {
    // The crux: an EMPTY successful read must NOT be treated as a failure. It is
    // an honest, unconfigured inspection — 0% and NOT complete, never READ_FAILED.
    authorityState.result = overlappingAuthority("occ-lead");
    adminState.spec = validSpec({ rooms: { data: [], error: null } });

    const outcome = await getInspectionViewForUser(INSPECTION_ID, "user-lead");

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.data.rooms).toEqual([]);
    expect(outcome.data.progress.percentComplete).toBe(0);
    expect(outcome.data.roomWorkflowComplete).toBe(false);
  });
});
