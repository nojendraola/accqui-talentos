import { describe, expect, it } from "vitest";
import { applyDiscoveryRadius, discoveryDistanceKm, discoveryDistanceLabel, discoveryVenueCoordinates, nearestDiscoveryDistanceKm, validDiscoveryCoordinates } from "@/lib/rewards/discovery-radius";

const origin = { latitude: 0, longitude: 0 }; // Synthetic maths fixtures, never catalogue content.
const nearby = { name: "near", locations: [{ latitude: 0, longitude: 0.01 }] };
const farther = { name: "far", locations: [{ latitude: 0, longitude: 0.1 }] };
const unknown = { name: "unknown", locations: [] };

describe("local discovery radius", () => {
  it.each([null, {}, { latitude: null, longitude: 0 }, { latitude: "0", longitude: 0 }, { latitude: NaN, longitude: 0 }, { latitude: Infinity, longitude: 0 }, { latitude: 90.01, longitude: 0 }, { latitude: 0, longitude: -180.01 }])("refuses malformed coordinates %j without coercion", (value) => {
    expect(validDiscoveryCoordinates(value)).toBe(false);
  });
  it("accepts zero and inclusive coordinate boundaries", () => {
    expect(validDiscoveryCoordinates(origin)).toBe(true);
    expect(validDiscoveryCoordinates({ latitude: -90, longitude: 180 })).toBe(true);
  });
  it("projects only complete validated venue pairs for the live view model", () => {
    expect(discoveryVenueCoordinates([{ latitude: 53.8, longitude: -1.5, address: "Venue address" }, { latitude: 0 }, { latitude: "0", longitude: 0 }, null])).toEqual([{ latitude: 53.8, longitude: -1.5 }]);
  });
  it("measures straight-line kilometres and handles the antimeridian", () => {
    expect(discoveryDistanceKm(origin, origin)).toBe(0);
    expect(discoveryDistanceKm(origin, { latitude: 0, longitude: 1 })).toBeCloseTo(111.195, 3);
    expect(discoveryDistanceKm({ latitude: 0, longitude: 179.9 }, { latitude: 0, longitude: -179.9 })).toBeCloseTo(22.239, 3);
  });
  it("uses the nearest valid venue, including a non-primary branch", () => {
    expect(nearestDiscoveryDistanceKm(origin, { locations: [farther.locations[0], { latitude: NaN, longitude: 0 }, nearby.locations[0]] })).toBeCloseTo(1.112, 3);
    expect(nearestDiscoveryDistanceKm(origin, unknown)).toBeNull();
  });
  it("preserves every offer and order before a fix, even with radius/sort inputs", () => {
    expect(applyDiscoveryRadius([unknown, farther, nearby], null, 1, true).items.map(({ partner }) => partner.name)).toEqual(["unknown", "far", "near"]);
  });
  it("keeps unknown venues under all distances and stable nearest ties", () => {
    const tie = { ...nearby, name: "tie" };
    const input = Object.freeze([unknown, farther, nearby, tie]);
    const result = applyDiscoveryRadius(input, origin, null, true);
    expect(result.items.map(({ partner }) => partner.name)).toEqual(["near", "tie", "far", "unknown"]);
    expect(result.unavailableCount).toBe(1);
    expect(input[0]).toBe(unknown);
  });
  it("excludes unknown only for an explicit radius and includes its exact boundary", () => {
    const radius = discoveryDistanceKm(origin, nearby.locations[0])!;
    expect(applyDiscoveryRadius([unknown, nearby, farther], origin, radius).items.map(({ partner }) => partner.name)).toEqual(["near"]);
    expect(applyDiscoveryRadius([unknown, nearby], origin, radius - 0.00001).items).toEqual([]);
  });
  it.each([NaN, Infinity, -1, 0])("fails closed for invalid radius %s", (radius) => {
    expect(applyDiscoveryRadius([nearby, unknown], origin, radius).items).toEqual([]);
  });
  it("does not manufacture labels for missing distance or claim walking times", () => {
    expect(discoveryDistanceLabel(null)).toBe("Distance unavailable");
    expect(discoveryDistanceLabel(0)).toBe("Less than 0.1 km away · straight line");
    expect(discoveryDistanceLabel(1.112)).toBe("About 1.1 km away · straight line");
  });
});
