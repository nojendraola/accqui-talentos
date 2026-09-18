// When an event happens, as a customer and an administrator read it.
//
// The bug this pins: a same-day event — a gig from 14:00 to 20:00, which is the
// ORDINARY case — used to render as
//
//     Saturday 21 November
//     Sat 21 Nov, 14:00 GMT — ends Sat 21 Nov, 20:00 GMT
//
// stating the date three times and reading as though something had gone wrong.
// Nothing had: `ends_at > starts_at` is the only rule, and a same-day event has
// always been accepted by both the database and the validator. It only looked
// as though it had not been.
//
// And the second half: these formatters hard-coded Europe/London while the
// event carries its own IANA zone, so a Paris event at 20:00 was shown as 19:00.

import { describe, expect, it } from "vitest";
import { formatEventWhen } from "@/lib/events/preview-fixtures";

describe("an event that starts and ends on the same day", () => {
  it("states the day once and gives both clock times", () => {
    const when = formatEventWhen(
      "2026-11-21T14:00:00.000Z", "2026-11-21T20:00:00.000Z", "Europe/London");
    expect(when.date).toBe("Saturday 21 November");
    expect(when.time).toBe("14:00 — 20:00 GMT");
    expect(when.overnight).toBe(false);
  });

  it("does not repeat the date inside the times", () => {
    const when = formatEventWhen(
      "2026-11-21T14:00:00.000Z", "2026-11-21T20:00:00.000Z", "Europe/London");
    // The whole complaint, as an assertion.
    expect(when.time).not.toMatch(/Nov/);
    expect(when.time).not.toMatch(/Sat/);
  });

  it("names the zone once, not twice", () => {
    const when = formatEventWhen(
      "2026-11-21T14:00:00.000Z", "2026-11-21T20:00:00.000Z", "Europe/London");
    expect(when.time.match(/GMT/g)).toHaveLength(1);
  });

  it("handles a British summer evening", () => {
    const when = formatEventWhen(
      "2026-07-04T18:00:00.000Z", "2026-07-04T22:00:00.000Z", "Europe/London");
    expect(when.date).toBe("Saturday 4 July");
    expect(when.time).toBe("19:00 — 23:00 BST");
    expect(when.overnight).toBe(false);
  });

  it("counts a minute before midnight as the same day", () => {
    const when = formatEventWhen(
      "2026-11-21T14:00:00.000Z", "2026-11-21T23:59:00.000Z", "Europe/London");
    expect(when.overnight).toBe(false);
    expect(when.time).toBe("14:00 — 23:59 GMT");
  });
});

describe("an event that runs past midnight", () => {
  it("names the second day, because that is when repetition helps", () => {
    const when = formatEventWhen(
      "2026-11-21T21:00:00.000Z", "2026-11-22T02:00:00.000Z", "Europe/London");
    expect(when.date).toBe("Saturday 21 November");
    expect(when.time).toBe("21:00 — 02:00 GMT on Sun 22 Nov");
    expect(when.overnight).toBe(true);
  });

  it("counts midnight exactly as the next day", () => {
    const when = formatEventWhen(
      "2026-11-21T21:00:00.000Z", "2026-11-22T00:00:00.000Z", "Europe/London");
    expect(when.overnight).toBe(true);
    expect(when.time).toMatch(/on Sun 22 Nov$/);
  });
});

describe("the times are the venue's, not the reader's", () => {
  it("shows a Paris event at its own door time", () => {
    // 19:00Z is 20:00 in Paris. Hard-coding Europe/London showed 19:00 — an
    // hour early, to everybody.
    const when = formatEventWhen(
      "2026-11-21T19:00:00.000Z", "2026-11-21T21:00:00.000Z", "Europe/Paris");
    expect(when.time).toBe("20:00 — 22:00 CET");
    expect(when.date).toBe("Saturday 21 November");
    expect(when.overnight).toBe(false);
  });

  it("and calls the SAME instants overnight in Paris when they are", () => {
    // 23:00Z is already 00:00 on the 22nd in Paris, so the same pair of
    // instants is one evening in London and two days in Paris. Caught by this
    // test expecting the London answer for a Paris venue.
    const paris = formatEventWhen(
      "2026-11-21T19:00:00.000Z", "2026-11-21T23:00:00.000Z", "Europe/Paris");
    const london = formatEventWhen(
      "2026-11-21T19:00:00.000Z", "2026-11-21T23:00:00.000Z", "Europe/London");
    expect(paris.overnight).toBe(true);
    expect(london.overnight).toBe(false);
  });

  it("gives each venue its own clock", () => {
    // One pair of instants, two venues, two different readings.
    const newYork = formatEventWhen(
      "2026-11-21T18:00:00.000Z", "2026-11-21T23:00:00.000Z", "America/New_York");
    // 13:00 to 18:00 local — one afternoon, no date in the time string.
    expect(newYork.overnight).toBe(false);
    expect(newYork.time).toMatch(/^13:00 — 18:00/);

    // The same pair of instants read in London spans 18:00 to 23:00: also one
    // day, but a different one and different clock times.
    const london = formatEventWhen(
      "2026-11-21T18:00:00.000Z", "2026-11-21T23:00:00.000Z", "Europe/London");
    expect(london.time).toMatch(/^18:00 — 23:00/);
    expect(london.time).not.toBe(newYork.time);
  });

  it("counts an event as overnight only where it actually happens", () => {
    // 22:00 to 03:00 UTC. In London that crosses midnight; in New York it is
    // 17:00 to 22:00 the same afternoon.
    const startsAt = "2026-11-21T22:00:00.000Z";
    const endsAt = "2026-11-22T03:00:00.000Z";
    expect(formatEventWhen(startsAt, endsAt, "Europe/London").overnight).toBe(true);
    expect(formatEventWhen(startsAt, endsAt, "America/New_York").overnight).toBe(false);
  });
});

describe("a zone the platform cannot use", () => {
  it("still renders rather than blanking the listing", () => {
    // The column is constrained and the validator checks the zone, so this is a
    // fallback for the impossible — but a listing that renders nothing is worse
    // than one that renders an hour out.
    const when = formatEventWhen(
      "2026-11-21T14:00:00.000Z", "2026-11-21T20:00:00.000Z", "Not/AZone");
    expect(when.date).toBe("Saturday 21 November");
    expect(when.time).toBe("14:00 — 20:00 GMT");
  });
});
