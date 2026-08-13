// Occupancy period arithmetic — the security-critical boundary cases.
//
// These tests exist because, once evidence access lands, "did these two people
// live here at the same time?" decides who can read whose photographs. The
// back-to-back case is the one that matters most: getting it wrong by one day
// leaks a departing tenant's evidence to the arriving one.

import { describe, expect, it } from "vitest";
import {
  addDays,
  canActOnProperty,
  canReadProperty,
  daysBetween,
  exclusiveEnd,
  isIsoDate,
  isValidPeriod,
  periodCoversDate,
  periodsOverlap,
} from "@/lib/property/occupancy";

describe("isIsoDate", () => {
  it("accepts real calendar dates", () => {
    expect(isIsoDate("2026-09-01")).toBe(true);
    expect(isIsoDate("2024-02-29")).toBe(true); // leap year
  });

  it("rejects impossible and malformed dates", () => {
    expect(isIsoDate("2026-02-31")).toBe(false);
    expect(isIsoDate("2025-02-29")).toBe(false); // not a leap year
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("01-09-2026")).toBe(false);
    expect(isIsoDate("2026-9-1")).toBe(false);
    expect(isIsoDate("")).toBe(false);
    expect(isIsoDate(null)).toBe(false);
    expect(isIsoDate(20260901)).toBe(false);
  });
});

describe("date helpers", () => {
  it("adds days across month and year boundaries", () => {
    expect(addDays("2026-08-31", 1)).toBe("2026-09-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
  });

  it("counts days between dates, signed", () => {
    expect(daysBetween("2026-09-01", "2026-09-30")).toBe(29);
    expect(daysBetween("2026-09-30", "2026-09-01")).toBe(-29);
    expect(daysBetween("2026-09-01", "2026-09-01")).toBe(0);
  });

  it("survives a BST->GMT transition without drifting", () => {
    // UK clocks go back on 2026-10-25. Calendar arithmetic must not care.
    expect(addDays("2026-10-24", 2)).toBe("2026-10-26");
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2);
  });
});

describe("exclusiveEnd — ends_on is INCLUSIVE", () => {
  it("converts an inclusive last day to an exclusive bound", () => {
    expect(exclusiveEnd({ startsOn: "2026-09-01", endsOn: "2026-08-31" })).toBe(
      "2026-09-01",
    );
  });

  it("returns null for a still-resident occupancy", () => {
    expect(exclusiveEnd({ startsOn: "2026-09-01", endsOn: null })).toBeNull();
  });
});

describe("periodsOverlap", () => {
  it("BACK-TO-BACK OCCUPANCIES DO NOT OVERLAP", () => {
    // The single most important assertion in this file. A ends 31 Aug, B starts
    // 1 Sep: they never co-resided, so B must never read A's evidence.
    const a = { startsOn: "2026-01-01", endsOn: "2026-08-31" };
    const b = { startsOn: "2026-09-01", endsOn: null };
    expect(periodsOverlap(a, b)).toBe(false);
    expect(periodsOverlap(b, a)).toBe(false);
  });

  it("treats a same-day changeover as an overlap", () => {
    // A's last day IS B's first day — they were both there that day.
    const a = { startsOn: "2026-01-01", endsOn: "2026-08-31" };
    const b = { startsOn: "2026-08-31", endsOn: null };
    expect(periodsOverlap(a, b)).toBe(true);
    expect(periodsOverlap(b, a)).toBe(true);
  });

  it("detects ordinary co-residency", () => {
    const ola = { startsOn: "2026-09-01", endsOn: null };
    const sarah = { startsOn: "2026-09-01", endsOn: null };
    expect(periodsOverlap(ola, sarah)).toBe(true);
  });

  it("Case D — an occupant joining later still overlaps the sitting tenants", () => {
    const existing = { startsOn: "2026-09-01", endsOn: null };
    const joiner = { startsOn: "2027-01-01", endsOn: null };
    expect(periodsOverlap(existing, joiner)).toBe(true);
  });

  it("Case E — a returning occupant's two periods do not overlap each other", () => {
    const first = { startsOn: "2025-09-01", endsOn: "2026-08-31" };
    const second = { startsOn: "2027-09-01", endsOn: null };
    expect(periodsOverlap(first, second)).toBe(false);
  });

  it("handles a fully contained period", () => {
    const long = { startsOn: "2026-01-01", endsOn: "2026-12-31" };
    const short = { startsOn: "2026-06-01", endsOn: "2026-06-30" };
    expect(periodsOverlap(long, short)).toBe(true);
  });

  it("treats two open-ended periods as overlapping", () => {
    expect(
      periodsOverlap(
        { startsOn: "2020-01-01", endsOn: null },
        { startsOn: "2030-01-01", endsOn: null },
      ),
    ).toBe(true);
  });

  it("does not overlap when a gap separates the periods", () => {
    const a = { startsOn: "2026-01-01", endsOn: "2026-06-30" };
    const b = { startsOn: "2026-08-01", endsOn: null };
    expect(periodsOverlap(a, b)).toBe(false);
  });

  it("treats a single-day occupancy as covering exactly that day", () => {
    const oneDay = { startsOn: "2026-09-01", endsOn: "2026-09-01" };
    expect(periodsOverlap(oneDay, { startsOn: "2026-09-01", endsOn: null })).toBe(true);
    expect(periodsOverlap(oneDay, { startsOn: "2026-09-02", endsOn: null })).toBe(false);
  });
});

describe("periodCoversDate", () => {
  it("includes the inclusive last day and excludes the next", () => {
    const p = { startsOn: "2026-09-01", endsOn: "2026-09-30" };
    expect(periodCoversDate(p, "2026-09-01")).toBe(true);
    expect(periodCoversDate(p, "2026-09-30")).toBe(true);
    expect(periodCoversDate(p, "2026-10-01")).toBe(false);
    expect(periodCoversDate(p, "2026-08-31")).toBe(false);
  });
});

describe("isValidPeriod", () => {
  it("rejects an end before the start", () => {
    expect(isValidPeriod({ startsOn: "2026-09-01", endsOn: "2026-08-31" })).toBe(false);
  });
  it("accepts equal start and end", () => {
    expect(isValidPeriod({ startsOn: "2026-09-01", endsOn: "2026-09-01" })).toBe(true);
  });
  it("accepts an open-ended period", () => {
    expect(isValidPeriod({ startsOn: "2026-09-01", endsOn: null })).toBe(true);
  });
});

describe("occupancy status predicates", () => {
  it("lets a FORMER occupant keep reading — status='active' is not the read rule", () => {
    // A move-in record exists to be produced at move-out or in a later dispute.
    expect(canReadProperty("ENDED")).toBe(true);
    expect(canReadProperty("ACTIVE")).toBe(true);
  });

  it("denies read to pending and revoked occupancies", () => {
    expect(canReadProperty("PENDING")).toBe(false);
    expect(canReadProperty("REVOKED")).toBe(false);
  });

  it("restricts present-tense actions to active occupancies only", () => {
    expect(canActOnProperty("ACTIVE")).toBe(true);
    expect(canActOnProperty("ENDED")).toBe(false);
    expect(canActOnProperty("PENDING")).toBe(false);
    expect(canActOnProperty("REVOKED")).toBe(false);
  });
});
