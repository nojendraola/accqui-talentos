import { describe, expect, it } from "vitest";
import { catalogueOpeningHours, partnerVisitHours } from "@/lib/rewards/discovery-partners";
import type { GooglePlaceEnrichment } from "@/lib/rewards/catalogue";

const splitHours = [
  { day: 1, opens: "12:00", closes: "14:00" },
  { day: 1, opens: "17:00", closes: "22:00" },
];
const google: GooglePlaceEnrichment = {
  placeId: "fixture", displayName: "Fixture", formattedAddress: "Fixture", googleMapsUri: "https://maps.example.test/",
  openNow: true, weekdayDescriptions: ["Monday: 00:00–24:00"], serviceOptions: [], accessibilityOptions: [], photoAttributions: [], photos: [], reviews: [],
};

describe("member catalogue opening hours", () => {
  it("retains all fourteen split periods and strips unneeded fields", () => {
    const week = Array.from({ length: 7 }, (_, day) => splitHours.map((period) => ({ ...period, day, privateField: "omit" }))).flat();
    expect(catalogueOpeningHours(week)).toHaveLength(14);
    expect(catalogueOpeningHours(week)?.[0]).toEqual({ day: 0, opens: "12:00", closes: "14:00" });
  });
  it.each([undefined, null, {}, [{ day: "1", opens: "12:00", closes: "14:00" }], [{ day: 7, opens: "12:00", closes: "14:00" }], [{ day: 1, opens: "12:00" }], [{ day: 1, opens: "24:00", closes: "24:00" }], [{ day: 1, opens: "12:00", closes: "12:00" }], [{ day: 1, opens: "09:99", closes: "14:00" }]])("keeps malformed/absent hours unknown: %j", (value) => {
    expect(catalogueOpeningHours(value)).toBeUndefined();
  });
  it.each([
    ["2026-10-05T10:59:00Z", false], ["2026-10-05T11:00:00Z", true],
    ["2026-10-05T13:00:00Z", false], ["2026-10-05T16:00:00Z", true],
    ["2026-10-05T21:00:00Z", false], ["2026-10-06T11:00:00Z", false],
  ])("uses owned split hours at %s, ahead of conflicting Google hours", (time, openNow) => {
    const result = partnerVisitHours({ ownedOpeningHours: splitHours, ownedHoursLocationName: "Primary venue", google }, new Date(time));
    expect(result).toMatchObject({ source: "partner", locationName: "Primary venue", openNow });
    expect(result?.weekdayDescriptions[0]).toBe("Monday: 12:00–14:00, 17:00–22:00");
    expect(result?.weekdayDescriptions[1]).toBe("Tuesday: Closed");
  });
  it("works without Google, and represents midnight and week-wrapping overnight periods", () => {
    const hours = [{ day: 6, opens: "22:00", closes: "02:00" }, { day: 0, opens: "22:00", closes: "24:00" }];
    expect(partnerVisitHours({ ownedOpeningHours: hours }, new Date("2026-10-04T00:30:00Z"))?.openNow).toBe(true);
    expect(partnerVisitHours({ ownedOpeningHours: hours }, new Date("2026-10-04T01:00:00Z"))?.openNow).toBe(false);
    expect(partnerVisitHours({ ownedOpeningHours: hours }, new Date("2026-10-04T23:00:00Z"))?.openNow).toBe(false);
    expect(partnerVisitHours({ ownedOpeningHours: [{ day: 0, opens: "22:00", closes: "02:00" }] }, new Date("2026-10-05T00:30:00Z"))?.openNow).toBe(true);
  });
  it.each(["2026-03-29T08:00:00Z", "2026-10-25T09:00:00Z"])("uses venue time across British clock changes: %s", (time) => {
    expect(partnerVisitHours({ ownedOpeningHours: [{ day: 0, opens: "09:00", closes: "10:00" }] }, new Date(time))?.openNow).toBe(true);
  });
  it("does not invent a schedule or closed badge when hours are absent", () => {
    expect(partnerVisitHours({})).toBeUndefined();
    expect(partnerVisitHours({ ownedOpeningHours: [] })).toBeUndefined();
    expect(partnerVisitHours({ google })).toMatchObject({ source: "google", openNow: true, weekdayDescriptions: google.weekdayDescriptions });
    expect(partnerVisitHours({ ownedOpeningHours: [] , google })?.source).toBe("google");
    expect(partnerVisitHours({ google: { ...google, openNow: undefined, weekdayDescriptions: [] } })).toBeUndefined();
    expect(partnerVisitHours({ ownedOpeningHours: splitHours }, new Date(NaN))).not.toHaveProperty("openNow");
  });
});
