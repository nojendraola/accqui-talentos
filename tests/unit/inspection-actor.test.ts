// Binding a user to the EXACT participant + occupancy for one inspection.
//
// The returning-occupant case is the reason this module exists, so it is pinned
// here rather than assumed.

import { describe, expect, it } from "vitest";
import {
  resolveInspectionActor,
  type ActorOccupancy,
  type ActorParticipant,
} from "@/lib/property/inspection-actor";
import type { InspectionRef } from "@/lib/property/inspection-access";

const PROPERTY = "11111111-1111-4111-8111-111111111111";
const INSPECTION = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";

const occ = (over: Partial<ActorOccupancy> & { id: string }): ActorOccupancy => ({
  propertyId: PROPERTY,
  userId: USER,
  status: "ACTIVE",
  startsOn: "2027-01-01",
  endsOn: null,
  ...over,
});

const part = (over: Partial<ActorParticipant> & { id: string; propertyOccupancyId: string }): ActorParticipant => ({
  inspectionId: INSPECTION,
  propertyId: PROPERTY,
  status: "ACTIVE",
  ...over,
});

const inspection = (over: Partial<InspectionRef> = {}): InspectionRef => ({
  id: INSPECTION,
  propertyId: PROPERTY,
  status: "IN_PROGRESS",
  windowStartsOn: "2027-02-01",
  windowEndsOn: "2027-02-14",
  ...over,
});

describe("resolveInspectionActor — the ordinary case", () => {
  it("binds a single occupancy through its participant row", () => {
    const o = occ({ id: "occ-a" });
    const p = part({ id: "p-a", propertyOccupancyId: "occ-a" });
    const r = resolveInspectionActor([o], [p], inspection());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.occupancy.id).toBe("occ-a");
      expect(r.participant.id).toBe("p-a");
    }
  });

  it("ignores other people's participant rows", () => {
    const o = occ({ id: "occ-a" });
    const mine = part({ id: "p-a", propertyOccupancyId: "occ-a" });
    const theirs = part({ id: "p-b", propertyOccupancyId: "occ-someone-else" });
    const r = resolveInspectionActor([o], [theirs, mine], inspection());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.participant.id).toBe("p-a");
  });
});

describe("resolveInspectionActor — THE RETURNING OCCUPANT", () => {
  // Occupancy A 2025–2026, occupancy B 2027–2028, inspection in 2027.
  // `getPropertyAuthority()` would pick whichever is ACTIVE-or-most-recent and
  // could bind the wrong period; this resolver must bind through the
  // participant row instead.
  const past = occ({ id: "occ-past", status: "ENDED", startsOn: "2025-06-01", endsOn: "2026-05-31" });
  const current = occ({ id: "occ-current", startsOn: "2027-01-01", endsOn: "2028-01-01" });

  it("binds the occupancy the INSPECTION names, not the most recent one", () => {
    // The inspection belongs to the EARLIER period.
    const oldInspection = inspection({ windowStartsOn: "2025-07-01", windowEndsOn: "2025-07-14" });
    const p = part({ id: "p-past", propertyOccupancyId: "occ-past" });
    const r = resolveInspectionActor([current, past], [p], oldInspection);
    expect(r.ok).toBe(true);
    // The bug this file exists for would have produced occ-current here.
    if (r.ok) expect(r.occupancy.id).toBe("occ-past");
  });

  it("binds the CURRENT period for a current inspection", () => {
    const p = part({ id: "p-current", propertyOccupancyId: "occ-current" });
    const r = resolveInspectionActor([past, current], [p], inspection());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.occupancy.id).toBe("occ-current");
  });

  it("order of the occupancy list never changes the answer", () => {
    const p = part({ id: "p-current", propertyOccupancyId: "occ-current" });
    const a = resolveInspectionActor([past, current], [p], inspection());
    const b = resolveInspectionActor([current, past], [p], inspection());
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.occupancy.id).toBe(b.occupancy.id);
  });
});

describe("resolveInspectionActor — fails closed", () => {
  it("refuses when the user has no occupancy at the property", () => {
    const r = resolveInspectionActor([], [part({ id: "p", propertyOccupancyId: "occ-a" })], inspection());
    expect(r).toEqual({ ok: false, reason: "NO_OCCUPANCY" });
  });

  it("refuses when none of the user's occupancies is enrolled", () => {
    const r = resolveInspectionActor(
      [occ({ id: "occ-a" })],
      [part({ id: "p", propertyOccupancyId: "occ-other" })],
      inspection(),
    );
    expect(r).toEqual({ ok: false, reason: "NO_PARTICIPANT" });
  });

  it("REFUSES rather than guessing when two of the user's periods are enrolled", () => {
    // No honest tie-break exists, so none is applied.
    const r = resolveInspectionActor(
      [occ({ id: "occ-a" }), occ({ id: "occ-b" })],
      [
        part({ id: "p-a", propertyOccupancyId: "occ-a" }),
        part({ id: "p-b", propertyOccupancyId: "occ-b" }),
      ],
      inspection(),
    );
    expect(r).toEqual({ ok: false, reason: "AMBIGUOUS_PARTICIPANT" });
  });

  it("refuses a FUTURE occupancy — joining later never backdates evidence", () => {
    const future = occ({ id: "occ-future", startsOn: "2028-06-01", endsOn: null });
    const r = resolveInspectionActor(
      [future],
      [part({ id: "p", propertyOccupancyId: "occ-future" })],
      inspection(),
    );
    expect(r).toEqual({ ok: false, reason: "OCCUPANCY_OUTSIDE_WINDOW" });
  });

  it("refuses an occupancy that ended before the window opened", () => {
    const gone = occ({ id: "occ-gone", status: "ENDED", startsOn: "2025-01-01", endsOn: "2025-12-31" });
    const r = resolveInspectionActor(
      [gone],
      [part({ id: "p", propertyOccupancyId: "occ-gone" })],
      inspection(),
    );
    expect(r).toEqual({ ok: false, reason: "OCCUPANCY_OUTSIDE_WINDOW" });
  });

  it("refuses a participant row from a different inspection", () => {
    const r = resolveInspectionActor(
      [occ({ id: "occ-a" })],
      [part({ id: "p", propertyOccupancyId: "occ-a", inspectionId: "other-inspection" })],
      inspection(),
    );
    expect(r).toEqual({ ok: false, reason: "NO_PARTICIPANT" });
  });

  it("refuses when the participant names a different property", () => {
    const r = resolveInspectionActor(
      [occ({ id: "occ-a" })],
      [part({ id: "p", propertyOccupancyId: "occ-a", propertyId: "other-property" })],
      inspection(),
    );
    expect(r).toEqual({ ok: false, reason: "PROPERTY_MISMATCH" });
  });

  it("ignores occupancies at other properties entirely", () => {
    const elsewhere = occ({ id: "occ-elsewhere", propertyId: "other-property" });
    const r = resolveInspectionActor(
      [elsewhere],
      [part({ id: "p", propertyOccupancyId: "occ-elsewhere" })],
      inspection(),
    );
    expect(r).toEqual({ ok: false, reason: "NO_OCCUPANCY" });
  });

  it("an ENDED occupancy that overlapped the window still resolves — 'ended' still reads", () => {
    const ended = occ({ id: "occ-ended", status: "ENDED", startsOn: "2027-01-01", endsOn: "2027-03-01" });
    const r = resolveInspectionActor(
      [ended],
      [part({ id: "p", propertyOccupancyId: "occ-ended" })],
      inspection(),
    );
    expect(r.ok).toBe(true);
  });
});
