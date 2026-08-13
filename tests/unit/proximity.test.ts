// The proximity gate — distance, the accuracy-first rule, the effective radius,
// and the hard gate.
//
// This is the trust boundary of the product, so the boundary cases are pinned
// rather than assumed.

import { describe, expect, it } from "vitest";
import {
  calculateDistanceMetres,
  isValidLatitude,
  isValidLongitude,
} from "@/lib/property/geo";
import {
  anchorUsability,
  decideProximity,
  effectiveRadiusMetres,
  proximityMessage,
  parseReportedAccuracy,
  recordableAccuracyMetres,
  MAX_RECORDABLE_ACCURACY_METRES,
  MOVE_IN_GEOFENCE_BASE_RADIUS_METRES,
  MOVE_IN_MAX_EFFECTIVE_RADIUS_METRES,
  MOVE_IN_MAX_LOCATION_ACCURACY_METRES,
  PROXIMITY_ALGORITHM_VERSION,
  PROXIMITY_RESULTS,
  type AnchorQuality,
} from "@/lib/property/proximity";

// A real address in Leeds, and points a known distance from it.
const HOME = { latitude: 53.801277, longitude: -1.548567 };

/** Move north by `metres`. 1 degree of latitude ≈ 111_320 m. */
function north(from: typeof HOME, metres: number) {
  return { latitude: from.latitude + metres / 111_320, longitude: from.longitude };
}

describe("calculateDistanceMetres", () => {
  it("is ~0 for the same coordinate", () => {
    expect(calculateDistanceMetres(HOME, HOME)).toBeCloseTo(0, 6);
  });

  it("matches a known nearby offset", () => {
    const d = calculateDistanceMetres(HOME, north(HOME, 50));
    expect(d).toBeGreaterThan(49);
    expect(d).toBeLessThan(51);
  });

  it("matches a known far offset", () => {
    const d = calculateDistanceMetres(HOME, north(HOME, 5000));
    expect(d).toBeGreaterThan(4980);
    expect(d).toBeLessThan(5020);
  });

  it("is symmetric", () => {
    const a = calculateDistanceMetres(HOME, north(HOME, 120));
    const b = calculateDistanceMetres(north(HOME, 120), HOME);
    expect(a).toBeCloseTo(b as number, 9);
  });

  it("handles a known long-haul pair (London → Leeds ≈ 275 km)", () => {
    const london = { latitude: 51.5074, longitude: -0.1278 };
    const d = calculateDistanceMetres(london, HOME)!;
    expect(d).toBeGreaterThan(265_000);
    expect(d).toBeLessThan(285_000);
  });

  it("returns null — never NaN — for invalid coordinates", () => {
    // NaN would compare false against every radius and silently read as a fail,
    // but a null is unmistakable.
    expect(calculateDistanceMetres({ latitude: 91, longitude: 0 }, HOME)).toBeNull();
    expect(calculateDistanceMetres({ latitude: 0, longitude: 181 }, HOME)).toBeNull();
    expect(calculateDistanceMetres({ latitude: NaN, longitude: 0 }, HOME)).toBeNull();
    expect(calculateDistanceMetres({ latitude: Infinity, longitude: 0 }, HOME)).toBeNull();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(calculateDistanceMetres(null as any, HOME)).toBeNull();
  });

  it("validates latitude and longitude ranges", () => {
    expect(isValidLatitude(90)).toBe(true);
    expect(isValidLatitude(-90)).toBe(true);
    expect(isValidLatitude(90.0001)).toBe(false);
    expect(isValidLongitude(180)).toBe(true);
    expect(isValidLongitude(-180.1)).toBe(false);
    expect(isValidLatitude("53" as unknown)).toBe(false);
  });
});

describe("anchor quality policy", () => {
  it("accepts ROOFTOP with no added uncertainty", () => {
    const u = anchorUsability("ROOFTOP");
    expect(u.usable).toBe(true);
    if (u.usable) expect(u.uncertaintyMetres).toBe(0);
  });

  it("accepts APPROXIMATE with bounded added uncertainty", () => {
    const u = anchorUsability("APPROXIMATE");
    expect(u.usable).toBe(true);
    if (u.usable) expect(u.uncertaintyMetres).toBe(25);
  });

  it("REFUSES a postcode centroid outright", () => {
    // A centroid can be well over 100m from the door. Accepting one would turn
    // a proximity check into a neighbourhood check.
    const u = anchorUsability("POSTCODE_CENTROID");
    expect(u.usable).toBe(false);
    if (!u.usable) expect(u.reason).toBe("TOO_IMPRECISE");
  });

  it("REFUSES NONE", () => {
    const u = anchorUsability("NONE");
    expect(u.usable).toBe(false);
    if (!u.usable) expect(u.reason).toBe("NO_COORDINATE");
  });
});

describe("effectiveRadiusMetres", () => {
  it("is base + accuracy + anchor uncertainty", () => {
    expect(effectiveRadiusMetres(10, 25)).toBe(
      MOVE_IN_GEOFENCE_BASE_RADIUS_METRES + 10 + 25,
    );
  });

  it("is exactly base for a perfect fix and a perfect anchor", () => {
    expect(effectiveRadiusMetres(0, 0)).toBe(MOVE_IN_GEOFENCE_BASE_RADIUS_METRES);
  });

  it("NEVER exceeds the maximum, however bad the inputs", () => {
    // The whole point of the cap: poor GPS must not inflate the accepted radius
    // until the check means nothing.
    expect(effectiveRadiusMetres(10_000, 10_000)).toBe(
      MOVE_IN_MAX_EFFECTIVE_RADIUS_METRES,
    );
    expect(effectiveRadiusMetres(100, 25)).toBe(MOVE_IN_MAX_EFFECTIVE_RADIUS_METRES);
  });

  it("clamps a negative accuracy rather than shrinking the radius", () => {
    expect(effectiveRadiusMetres(-50, 0)).toBe(MOVE_IN_GEOFENCE_BASE_RADIUS_METRES);
  });
});

describe("decideProximity — the hard gate", () => {
  const anchored = (over: Partial<Parameters<typeof decideProximity>[0]> = {}) => ({
    deviceLatitude: HOME.latitude,
    deviceLongitude: HOME.longitude,
    reportedAccuracyMetres: 10,
    propertyLatitude: HOME.latitude,
    propertyLongitude: HOME.longitude,
    anchorQuality: "APPROXIMATE" as AnchorQuality,
    ...over,
  });

  it("PASSES at the property with a good fix", () => {
    const d = decideProximity(anchored());
    expect(d.result).toBe("PROXIMITY_PASSED");
    expect(d.distanceMetres).toBeCloseTo(0, 3);
    expect(d.effectiveRadiusMetres).toBe(110); // 75 + 10 + 25
    expect(d.algorithmVersion).toBe(PROXIMITY_ALGORITHM_VERSION);
  });

  it("FAILS ON DISTANCE when clearly elsewhere", () => {
    const far = north(HOME, 5000);
    const d = decideProximity(
      anchored({ deviceLatitude: far.latitude, deviceLongitude: far.longitude }),
    );
    expect(d.result).toBe("PROXIMITY_FAILED_DISTANCE");
    expect(d.distanceMetres).toBeGreaterThan(4000);
  });

  it("ACCURACY IS CHECKED BEFORE DISTANCE — the headline ordering rule", () => {
    // Device is 5 km away AND has a terrible fix. It must report ACCURACY, not
    // DISTANCE: with a fix that bad we do not actually know where they are, so
    // "you appear to be away from the property" would be an unsupported claim.
    const far = north(HOME, 5000);
    const d = decideProximity(
      anchored({
        deviceLatitude: far.latitude,
        deviceLongitude: far.longitude,
        reportedAccuracyMetres: 5000,
      }),
    );
    expect(d.result).toBe("PROXIMITY_FAILED_ACCURACY");
    // and no distance is computed, so none is recorded
    expect(d.distanceMetres).toBeNull();
  });

  it("accepts exactly the maximum accuracy and rejects one metre worse", () => {
    expect(
      decideProximity(
        anchored({ reportedAccuracyMetres: MOVE_IN_MAX_LOCATION_ACCURACY_METRES }),
      ).result,
    ).toBe("PROXIMITY_PASSED");
    expect(
      decideProximity(
        anchored({ reportedAccuracyMetres: MOVE_IN_MAX_LOCATION_ACCURACY_METRES + 1 }),
      ).result,
    ).toBe("PROXIMITY_FAILED_ACCURACY");
  });

  it("NO ANCHOR when the property has no coordinate", () => {
    const d = decideProximity(
      anchored({ propertyLatitude: null, propertyLongitude: null, anchorQuality: "NONE" }),
    );
    expect(d.result).toBe("PROXIMITY_NO_PROPERTY_ANCHOR");
    expect(d.distanceMetres).toBeNull();
    expect(d.effectiveRadiusMetres).toBeNull();
  });

  it("NO ANCHOR for a postcode centroid, even with coordinates present", () => {
    // Coordinates exist, but they are not precise enough to make the claim.
    const d = decideProximity(anchored({ anchorQuality: "POSTCODE_CENTROID" }));
    expect(d.result).toBe("PROXIMITY_NO_PROPERTY_ANCHOR");
  });

  it("rejects a junk device fix rather than computing on it", () => {
    for (const bad of [
      { deviceLatitude: 91 },
      { deviceLongitude: 181 },
      { deviceLatitude: NaN },
      { reportedAccuracyMetres: NaN },
      { reportedAccuracyMetres: -1 },
      { reportedAccuracyMetres: Infinity },
    ]) {
      expect(decideProximity(anchored(bad)).result).toBe("PROXIMITY_FAILED_ACCURACY");
    }
  });

  it("passes just inside the effective radius and fails just outside", () => {
    // radius = 75 + 10 + 25 = 110
    const inside = north(HOME, 105);
    const outside = north(HOME, 115);
    expect(
      decideProximity(
        anchored({ deviceLatitude: inside.latitude, deviceLongitude: inside.longitude }),
      ).result,
    ).toBe("PROXIMITY_PASSED");
    expect(
      decideProximity(
        anchored({ deviceLatitude: outside.latitude, deviceLongitude: outside.longitude }),
      ).result,
    ).toBe("PROXIMITY_FAILED_DISTANCE");
  });

  it("a poor-but-allowed fix widens the radius, but only to the cap", () => {
    // accuracy 100 -> raw 75+100+25 = 200, capped at 150.
    const at140 = north(HOME, 140);
    const at160 = north(HOME, 160);
    expect(
      decideProximity(
        anchored({
          reportedAccuracyMetres: 100,
          deviceLatitude: at140.latitude,
          deviceLongitude: at140.longitude,
        }),
      ),
    ).toMatchObject({ result: "PROXIMITY_PASSED", effectiveRadiusMetres: 150 });
    expect(
      decideProximity(
        anchored({
          reportedAccuracyMetres: 100,
          deviceLatitude: at160.latitude,
          deviceLongitude: at160.longitude,
        }),
      ).result,
    ).toBe("PROXIMITY_FAILED_DISTANCE");
  });

  it("a PASS always carries the numbers that justify it", () => {
    // Mirrors the gate_passed_is_justified CHECK in 0030.
    const d = decideProximity(anchored());
    expect(d.result).toBe("PROXIMITY_PASSED");
    expect(d.distanceMetres).not.toBeNull();
    expect(d.effectiveRadiusMetres).not.toBeNull();
    expect(d.distanceMetres!).toBeLessThanOrEqual(d.effectiveRadiusMetres!);
  });
});

describe("renter-facing copy", () => {
  it("covers every result", () => {
    for (const r of PROXIMITY_RESULTS) {
      expect(proximityMessage(r).length).toBeGreaterThan(0);
    }
  });

  it("never uses the banned trust lexicon", () => {
    const banned =
      /\b(verified|certified|official|guarantee[ds]?|tamper.?proof|sealed|impossible to fake)\b/i;
    for (const r of PROXIMITY_RESULTS) {
      expect(proximityMessage(r)).not.toMatch(banned);
    }
  });

  it("never leaks distance, accuracy, radius or coordinates", () => {
    const leaky = /\b(\d+\s*(m|metres|meters)|latitude|longitude|radius|accuracy of)\b/i;
    for (const r of PROXIMITY_RESULTS) {
      expect(proximityMessage(r)).not.toMatch(leaky);
    }
  });
});

describe("recordableAccuracyMetres — the accuracy we can actually store", () => {
  // Both provenance columns are numeric(8,2). An unclamped write raises 22003,
  // which loses the whole attempt row — so a refusal caused by a hopeless fix
  // would be recorded as a generic error, throwing away the one number that
  // explains it.
  it("passes ordinary fixes through untouched", () => {
    expect(recordableAccuracyMetres(10)).toBe(10);
    expect(recordableAccuracyMetres(0)).toBe(0);
    expect(recordableAccuracyMetres(99.25)).toBe(99.25);
    expect(recordableAccuracyMetres("42")).toBe(42);
  });

  it("clamps a value the column could not hold", () => {
    expect(recordableAccuracyMetres(1e9)).toBe(MAX_RECORDABLE_ACCURACY_METRES);
    expect(recordableAccuracyMetres(1_000_000)).toBe(MAX_RECORDABLE_ACCURACY_METRES);
    expect(recordableAccuracyMetres(Number.MAX_VALUE)).toBe(MAX_RECORDABLE_ACCURACY_METRES);
  });

  it("keeps the clamp inside numeric(8,2)", () => {
    expect(MAX_RECORDABLE_ACCURACY_METRES).toBeLessThan(1_000_000);
  });

  it("returns null for anything that is not a usable measurement", () => {
    expect(recordableAccuracyMetres(undefined)).toBeNull();
    expect(recordableAccuracyMetres(null)).toBeNull();
    expect(recordableAccuracyMetres("not-a-number")).toBeNull();
    expect(recordableAccuracyMetres(Number.NaN)).toBeNull();
    expect(recordableAccuracyMetres(Number.POSITIVE_INFINITY)).toBeNull();
    expect(recordableAccuracyMetres(-1)).toBeNull();
  });

  it("a clamped accuracy still fails the gate — clamping records, it never admits", () => {
    // The clamp is a storage concern. It must not become a way for a hopeless
    // fix to squeeze back under the accuracy ceiling.
    expect(MAX_RECORDABLE_ACCURACY_METRES).toBeGreaterThan(
      MOVE_IN_MAX_LOCATION_ACCURACY_METRES,
    );
    const decision = decideProximity({
      deviceLatitude: 53.801277,
      deviceLongitude: -1.548567,
      reportedAccuracyMetres: 1e9,
      propertyLatitude: 53.801277,
      propertyLongitude: -1.548567,
      anchorQuality: "ROOFTOP",
    });
    expect(decision.result).toBe("PROXIMITY_FAILED_ACCURACY");
  });
});

describe("parseReportedAccuracy — absent is not 'perfect'", () => {
  // Number(null) === 0, and 0 metres is the STRONGEST accuracy claim the field
  // can make. Coercing here would record a request that said nothing about its
  // accuracy as having had a flawless fix.
  it("reads real numbers, including zero", () => {
    expect(parseReportedAccuracy(0)).toBe(0);
    expect(parseReportedAccuracy(12.5)).toBe(12.5);
    expect(parseReportedAccuracy("30")).toBe(30);
  });

  it("does NOT turn empty values into a perfect fix", () => {
    for (const empty of [null, undefined, "", "   ", [], false]) {
      expect(Number.isNaN(parseReportedAccuracy(empty))).toBe(true);
    }
  });

  it("an omitted accuracy is refused by the gate, not silently accepted", () => {
    const d = decideProximity({
      deviceLatitude: HOME.latitude,
      deviceLongitude: HOME.longitude,
      reportedAccuracyMetres: parseReportedAccuracy(null),
      propertyLatitude: HOME.latitude,
      propertyLongitude: HOME.longitude,
      anchorQuality: "ROOFTOP",
    });
    expect(d.result).toBe("PROXIMITY_FAILED_ACCURACY");
    expect(d.reason).toBe("INVALID_FIX");
    // and it must NOT be stored as 0 m
    expect(recordableAccuracyMetres(null)).toBeNull();
  });
});
