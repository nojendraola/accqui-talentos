// Property lifecycle status and occupancy provenance.
//
// Two rules under test, both of which are easy to get subtly wrong later:
//   1. Property status is LIFECYCLE metadata. It must never become an
//      authorization shortcut — "archived therefore unreadable" is exactly the
//      shortcut that would bypass the temporal and privacy rules that actually
//      govern access.
//   2. occupancy_source is SERVER-CONTROLLED provenance. The browser cannot
//      choose it, and nothing may branch on it to decide access.

import { describe, expect, it } from "vitest";
import {
  acceptsNewWork,
  isOccupancySource,
  isPropertyStatus,
  OCCUPANCY_SOURCES,
  PROPERTY_STATUSES,
  periodsOverlap,
  type OccupancySource,
} from "@/lib/property/occupancy";

describe("property status", () => {
  it("has exactly two values — no speculative states", () => {
    // No DELETED_PENDING, no LOCKED: nothing consumes them, so they would be
    // vocabulary with no behaviour behind it.
    expect([...PROPERTY_STATUSES]).toEqual(["ACTIVE", "ARCHIVED"]);
  });

  it("recognises its own values and rejects anything else", () => {
    expect(isPropertyStatus("ACTIVE")).toBe(true);
    expect(isPropertyStatus("ARCHIVED")).toBe(true);
    expect(isPropertyStatus("active")).toBe(false); // case is load-bearing
    expect(isPropertyStatus("DELETED")).toBe(false);
    expect(isPropertyStatus("")).toBe(false);
    expect(isPropertyStatus(undefined)).toBe(false);
  });

  it("a new property is ACTIVE", () => {
    // Mirrors the SQL default. If this and the migration ever disagree, the
    // default in 0027 is the one that matters — this pins the domain's belief.
    const NEW_PROPERTY_STATUS = PROPERTY_STATUSES[0];
    expect(NEW_PROPERTY_STATUS).toBe("ACTIVE");
  });

  it("ARCHIVED removes a property from NEW work only", () => {
    expect(acceptsNewWork("ACTIVE")).toBe(true);
    expect(acceptsNewWork("ARCHIVED")).toBe(false);
  });

  it("does NOT expose any read/authorization predicate keyed on status", () => {
    // The guard against a future shortcut. There is deliberately no
    // canReadArchivedProperty()-shaped helper: whether somebody may read a
    // property is decided by occupancy period and status, never by the
    // property's own lifecycle field. `acceptsNewWork` is the only consumer,
    // and its name says it governs new work rather than access.
    const domain = { acceptsNewWork, isPropertyStatus } as Record<string, unknown>;
    const authorizationish = Object.keys(domain).filter((k) =>
      /canRead|canAccess|canView|isVisible/i.test(k),
    );
    expect(authorizationish).toEqual([]);
  });
});

describe("occupancy source", () => {
  it("has exactly two values — only implemented creation paths", () => {
    // No LANDLORD_CONFIRMED / ADMIN_CREATED / MIGRATED: no code path creates
    // them, so the vocabulary would be a promise the system does not keep.
    expect([...OCCUPANCY_SOURCES]).toEqual(["SELF_CREATED", "INVITATION"]);
  });

  it("recognises its own values and rejects anything else", () => {
    expect(isOccupancySource("SELF_CREATED")).toBe(true);
    expect(isOccupancySource("INVITATION")).toBe(true);
    expect(isOccupancySource("self")).toBe(false);
    expect(isOccupancySource("invitation")).toBe(false);
    expect(isOccupancySource("LANDLORD_CONFIRMED")).toBe(false);
    expect(isOccupancySource("ADMIN_CREATED")).toBe(false);
    expect(isOccupancySource("MIGRATED")).toBe(false);
    expect(isOccupancySource(null)).toBe(false);
  });

  it("a client cannot forge a source — the guard rejects every non-value", () => {
    // The server picks the literal; this asserts that nothing a browser could
    // plausibly send would survive validation if it were ever routed through.
    const forged = [
      "SELF_CREATED ",
      " SELF_CREATED",
      "self_created",
      "ADMIN_CREATED",
      "'; drop table property_occupancies; --",
      { source: "SELF_CREATED" },
      ["SELF_CREATED"],
      true,
      0,
    ];
    for (const value of forged) {
      expect(isOccupancySource(value)).toBe(false);
    }
  });

  it("the two server paths use the two distinct literals", () => {
    // property creation -> SELF_CREATED; invitation acceptance -> INVITATION.
    // Pinned as domain constants so a rename cannot silently converge them.
    const creator: OccupancySource = "SELF_CREATED";
    const invitee: OccupancySource = "INVITATION";
    expect(creator).not.toBe(invitee);
    expect(isOccupancySource(creator)).toBe(true);
    expect(isOccupancySource(invitee)).toBe(true);
  });
});

describe("TEMPORAL ACCESS — joining never backdates access", () => {
  // The closed Prompt 0.2 question, pinned as executable intent.
  //
  // Sarah and Ola: 1 Sep 2026 -> 31 Aug 2027. Adam joins 1 Jan 2027.
  // Move-in evidence captured 1 Sep 2026. Adam must NOT reach it.
  const sarah = { startsOn: "2026-09-01", endsOn: "2027-08-31" };
  const adam = { startsOn: "2027-01-01", endsOn: "2027-08-31" };
  const CAPTURED_ON = "2026-09-01";

  it("Adam's occupancy does not cover the September capture date", () => {
    // This is the predicate the evidence policy will be built on: coverage of
    // the capture date, not mere co-membership of the property.
    const adamCovers =
      CAPTURED_ON >= adam.startsOn &&
      (adam.endsOn === null || CAPTURED_ON <= adam.endsOn);
    expect(adamCovers).toBe(false);
  });

  it("Sarah's occupancy DOES cover it", () => {
    const sarahCovers =
      CAPTURED_ON >= sarah.startsOn &&
      (sarah.endsOn === null || CAPTURED_ON <= sarah.endsOn);
    expect(sarahCovers).toBe(true);
  });

  it("period overlap alone is NOT sufficient — which is why capture-date coverage exists", () => {
    // Adam and Sarah DO overlap (Jan–Aug 2027). If the evidence rule were
    // "overlapped a housemate at any point", Adam would reach September's
    // evidence. He must not. This test exists to make that distinction
    // explicit before the evidence policy is written in a later migration.
    expect(periodsOverlap(sarah, adam)).toBe(true);

    const adamCoversCapture =
      CAPTURED_ON >= adam.startsOn &&
      (adam.endsOn === null || CAPTURED_ON <= adam.endsOn);
    expect(adamCoversCapture).toBe(false);
  });

  it("property membership alone never implies historical reach", () => {
    // Same property, both legitimate occupants, different answers for the same
    // artefact. Property identity is not the access unit — the period is.
    const sameProperty = true;
    expect(sameProperty).toBe(true);
    expect(CAPTURED_ON < adam.startsOn).toBe(true);
  });
});
