// Staff event administration: the predicates the screens are built on.
//
// Three things are worth pinning here because getting them wrong is silent:
//
//   1. WHEN an event happens. Times are typed as wall-clock at the venue and
//      stored as instants. A conversion that quietly uses the server's zone
//      moves every door time by an hour twice a year — and a British venue in
//      late March or late October is the normal case, not the edge one.
//   2. WHAT an artwork object name may be. The read path resolves a name to a
//      file, so a name that could contain a traversal, an absolute path, or
//      another event's id must be unrepresentable rather than filtered.
//   3. WHETHER administration is available at all. It is a development surface
//      and must fail closed in every direction, like the customer preview
//      guard next door.
//
// Pure functions only. Nothing here talks to the Events service, and nothing
// here is evidence that staff administration works end to end — that is
// tests/e2e/events-staff.spec.ts, against a running service and database.

import { afterEach, describe, expect, it, vi } from "vitest";
import { zonedInstant, toZonedInput } from "@/lib/events/administration/time";

describe("a door time is a time at the venue", () => {
  it("reads a winter evening in London as GMT", () => {
    expect(zonedInstant("2026-12-01T19:00", "Europe/London")).toBe("2026-12-01T19:00:00.000Z");
  });

  it("reads a summer evening in London as BST, an hour ahead of UTC", () => {
    expect(zonedInstant("2026-07-01T19:00", "Europe/London")).toBe("2026-07-01T18:00:00.000Z");
  });

  it("does not use the machine's own zone", () => {
    // The same wall time in two venues an hour apart is two different instants.
    // Paris, not Lisbon: Lisbon keeps the same offset as London all year, so it
    // would pass even if the zone were being ignored entirely.
    const london = zonedInstant("2026-07-01T19:00", "Europe/London");
    const paris = zonedInstant("2026-07-01T19:00", "Europe/Paris");
    expect(london).toBe("2026-07-01T18:00:00.000Z");
    expect(paris).toBe("2026-07-01T17:00:00.000Z");
    expect(zonedInstant("2026-07-01T19:00", "UTC")).toBe("2026-07-01T19:00:00.000Z");
  });

  it("gets the hour right on the evening the clocks go back", () => {
    // 25 October 2026, 02:00 BST → 01:00 GMT. A single-pass conversion resolves
    // an evening either side of this an hour out; this is why there are two.
    expect(zonedInstant("2026-10-25T19:00", "Europe/London")).toBe("2026-10-25T19:00:00.000Z");
    expect(zonedInstant("2026-10-24T19:00", "Europe/London")).toBe("2026-10-24T18:00:00.000Z");
  });

  it("gets the hour right on the evening the clocks go forward", () => {
    // 29 March 2026, 01:00 GMT → 02:00 BST.
    expect(zonedInstant("2026-03-29T19:00", "Europe/London")).toBe("2026-03-29T18:00:00.000Z");
    expect(zonedInstant("2026-03-28T19:00", "Europe/London")).toBe("2026-03-28T19:00:00.000Z");
  });

  it("refuses a date with no time, rather than assuming midnight", () => {
    // A door time without a time is not a door time.
    expect(zonedInstant("2026-12-01", "Europe/London")).toBeNull();
    expect(zonedInstant("", "Europe/London")).toBeNull();
    expect(zonedInstant("not a date", "Europe/London")).toBeNull();
    expect(zonedInstant("2026-13-45T19:00", "Europe/London")).toBeNull();
  });

  it("refuses an unusable zone rather than falling back to one", () => {
    // Falling back to UTC would publish an event an hour out, silently.
    expect(zonedInstant("2026-12-01T19:00", "Not/AZone")).toBeNull();
  });

  describe("and survives a round trip through the edit form", () => {
    for (const [wall, zone] of [
      ["2026-12-01T19:00", "Europe/London"],
      ["2026-07-01T19:00", "Europe/London"],
      ["2026-10-25T19:00", "Europe/London"],
      ["2026-03-29T19:00", "Europe/London"],
      ["2026-07-01T19:00", "Europe/Paris"],
      ["2026-01-05T09:30", "UTC"],
    ] as const) {
      it(`${wall} in ${zone} comes back unchanged`, () => {
        // Opening an event and saving it without touching anything must not
        // move its door time.
        const instant = zonedInstant(wall, zone);
        expect(instant).not.toBeNull();
        expect(toZonedInput(instant, zone)).toBe(wall);
      });
    }
  });

  it("renders an absent optional time as an empty field, not as the epoch", () => {
    expect(toZonedInput(null, "Europe/London")).toBe("");
    expect(toZonedInput(undefined, "Europe/London")).toBe("");
    expect(toZonedInput("not a date", "Europe/London")).toBe("");
  });
});

describe("artwork object names", () => {
  const EVENT = "3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  const DIGEST = "a".repeat(64);

  it("accepts only a name this server could have produced", async () => {
    const { isArtworkObjectName } = await import("@/lib/events/administration/artwork");
    expect(isArtworkObjectName(`events/${EVENT}/${DIGEST}.png`)).toBe(true);
    expect(isArtworkObjectName(`events/${EVENT}/${DIGEST}.jpg`)).toBe(true);
    expect(isArtworkObjectName(`events/${EVENT}/${DIGEST}.webp`)).toBe(true);
  });

  it("refuses traversal, absolute paths and anything outside the prefix", async () => {
    const { isArtworkObjectName } = await import("@/lib/events/administration/artwork");
    for (const name of [
      `events/${EVENT}/../../etc/passwd`,
      `../events/${EVENT}/${DIGEST}.png`,
      `/etc/passwd`,
      `/events/${EVENT}/${DIGEST}.png`,
      `events/${EVENT}/${DIGEST}.svg`,
      `events/${EVENT}/${DIGEST}.png.svg`,
      `secrets/${EVENT}/${DIGEST}.png`,
      `events/not-a-uuid/${DIGEST}.png`,
      `events/${EVENT}/short.png`,
      `events/${EVENT}/${DIGEST}`,
      `events/${EVENT}/${"g".repeat(64)}.png`,
      "",
    ]) {
      expect(isArtworkObjectName(name), name).toBe(false);
    }
  });

  it("gives a URL only for a name it accepts", async () => {
    const { artworkUrl } = await import("@/lib/events/administration/artwork");
    expect(artworkUrl(`events/${EVENT}/${DIGEST}.png`))
      .toBe(`/api/events-artwork/events/${EVENT}/${DIGEST}.png`);
    expect(artworkUrl("events/../secret.png")).toBeNull();
  });
});

describe("archived website administration", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it.each(["session", "development"])("refuses %s before any backend call", async mode => {
    vi.stubEnv("EVENTS_SURFACE_ENABLED", "true"); vi.stubEnv("EVENTS_API_BASE_URL", "http://127.0.0.1:8181"); vi.stubEnv("EVENTS_STAFF_ADMIN", mode); vi.stubEnv("EVENTS_DEV_STAFF_API_TOKEN", "synthetic-archive-check-token-00000");
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    const admin = await import("@/lib/events/administration/server");
    expect(admin.administrationMode()).toBe("off"); await expect(admin.staffCall("events", { method: "POST" })).rejects.toMatchObject({ code: "administration_unavailable" }); expect(fetch).not.toHaveBeenCalled();
  });
});
