// Room scope rules.
//
// The rule under test: scope has NO DEFAULT. An unclassified room must fail
// closed rather than silently become SHARED — defaulting would be a privacy bug
// wearing the costume of a convenience.

import { describe, expect, it } from "vitest";
import {
  canAssignRoomToOccupancy,
  isRoomScope,
  isRoomType,
  validateRoomDraft,
} from "@/lib/property/rooms";

describe("scope and type guards", () => {
  it("accepts only the two scopes, case-sensitively", () => {
    expect(isRoomScope("SHARED")).toBe(true);
    expect(isRoomScope("PRIVATE")).toBe(true);
    expect(isRoomScope("shared")).toBe(false);
    expect(isRoomScope("private")).toBe(false);
    expect(isRoomScope("")).toBe(false);
    expect(isRoomScope(undefined)).toBe(false);
  });

  it("accepts known room types only", () => {
    expect(isRoomType("bedroom")).toBe(true);
    expect(isRoomType("kitchen")).toBe(true);
    expect(isRoomType("dungeon")).toBe(false);
  });
});

describe("validateRoomDraft", () => {
  it("accepts a well-formed shared room", () => {
    const out = validateRoomDraft({
      roomType: "kitchen",
      displayName: "Kitchen",
      scope: "SHARED",
    });
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.room.scope).toBe("SHARED");
  });

  it("accepts a well-formed private room", () => {
    const out = validateRoomDraft({
      roomType: "bedroom",
      displayName: "Bedroom 1",
      scope: "PRIVATE",
      sequence: 3,
    });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.room.scope).toBe("PRIVATE");
      expect(out.room.sequence).toBe(3);
    }
  });

  it("REFUSES a room with no scope — it must not default to SHARED", () => {
    const out = validateRoomDraft({
      roomType: "bedroom",
      displayName: "Bedroom 1",
      scope: "",
    });
    expect(out.ok).toBe(false);
  });

  it("REFUSES an unrecognised scope rather than coercing it", () => {
    for (const scope of ["shared", "Private", "public", "SHARED ", "null"]) {
      expect(validateRoomDraft({ roomType: "bedroom", displayName: "B", scope }).ok).toBe(
        false,
      );
    }
  });

  it("refuses an empty or whitespace-only name", () => {
    expect(
      validateRoomDraft({ roomType: "bedroom", displayName: "   ", scope: "PRIVATE" }).ok,
    ).toBe(false);
  });

  it("refuses an over-long name", () => {
    expect(
      validateRoomDraft({
        roomType: "bedroom",
        displayName: "x".repeat(81),
        scope: "PRIVATE",
      }).ok,
    ).toBe(false);
  });

  it("refuses an unknown room type", () => {
    expect(
      validateRoomDraft({ roomType: "dungeon", displayName: "Dungeon", scope: "SHARED" })
        .ok,
    ).toBe(false);
  });

  it("trims the display name", () => {
    const out = validateRoomDraft({
      roomType: "kitchen",
      displayName: "  Kitchen  ",
      scope: "SHARED",
    });
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.room.displayName).toBe("Kitchen");
  });

  it("clamps a hostile sequence value instead of trusting it", () => {
    const out = validateRoomDraft({
      roomType: "kitchen",
      displayName: "Kitchen",
      scope: "SHARED",
      sequence: 10_000,
    });
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.room.sequence).toBe(999);
  });

  it("defaults a missing or non-finite sequence to 0", () => {
    for (const sequence of [undefined, NaN, Infinity]) {
      const out = validateRoomDraft({
        roomType: "kitchen",
        displayName: "Kitchen",
        scope: "SHARED",
        sequence: sequence as number | undefined,
      });
      expect(out.ok).toBe(true);
      if (out.ok) expect(out.room.sequence).toBe(0);
    }
  });
});

describe("canAssignRoomToOccupancy", () => {
  it("allows a PRIVATE room to be assigned", () => {
    expect(canAssignRoomToOccupancy("PRIVATE")).toBe(true);
  });

  it("REFUSES to hand a SHARED room to one person", () => {
    // The kitchen belongs to the household. Assigning it privately would, once
    // evidence lands, make shared-area photos look like one occupant's private
    // media. The database enforces this too (room_assignment_guard).
    expect(canAssignRoomToOccupancy("SHARED")).toBe(false);
  });
});
