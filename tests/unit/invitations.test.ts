// The invite backdate rule — the Prompt 0.2 security blocker.
//
// Threat model under test: property-scoped collaboration will be bounded by
// overlapping occupancy period. An occupancy that starts earlier sees more of
// the household's history. So an inviter who could choose an arbitrary
// starts_on could hand a stranger a housemate's entire record.

import { describe, expect, it } from "vitest";
import {
  defaultInviteStartsOn,
  INVITE_BACKDATE_MAX_DAYS,
  INVITE_FUTURE_MAX_DAYS,
  resolveInviteStartsOn,
  todayInLondon,
} from "@/lib/property/invitations";

const TODAY = "2027-01-15";

// Sarah has lived here since Sep 2026 and has months of evidence.
const sarahInvites = { inviterStartsOn: "2026-09-01", today: TODAY };

describe("resolveInviteStartsOn — the backdate bounds", () => {
  it("accepts today", () => {
    const out = resolveInviteStartsOn(TODAY, sarahInvites);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.startsOn).toBe(TODAY);
  });

  it("accepts a modest backdate inside the window", () => {
    const out = resolveInviteStartsOn("2027-01-01", sarahInvites);
    expect(out.ok).toBe(true);
  });

  it("accepts exactly the backdate limit", () => {
    // 2026-12-16 is exactly 30 days before 2027-01-15.
    const out = resolveInviteStartsOn("2026-12-16", sarahInvites);
    expect(out.ok).toBe(true);
  });

  it("REFUSES one day past the backdate limit", () => {
    const out = resolveInviteStartsOn("2026-12-15", sarahInvites);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("TOO_FAR_BACKDATED");
  });

  it("REFUSES the attack: backdating to reach a housemate's history", () => {
    // Mallory is invited with a start date before Sarah ever moved in. Even if
    // the 30-day rule somehow passed, this bound catches it independently.
    const out = resolveInviteStartsOn("2020-01-01", sarahInvites);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      // Whichever bound fires first, it must be a refusal, not a clamp.
      expect(["TOO_FAR_BACKDATED", "BEFORE_INVITER_START"]).toContain(out.code);
    }
  });

  it("REFUSES a date before the inviter's own occupancy started", () => {
    // A recent inviter cannot grant a window they never had, even well inside
    // the 30-day backdate allowance.
    const recentInviter = { inviterStartsOn: "2027-01-10", today: TODAY };
    const out = resolveInviteStartsOn("2027-01-05", recentInviter);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("BEFORE_INVITER_START");
  });

  it("accepts a date equal to the inviter's start", () => {
    const recentInviter = { inviterStartsOn: "2027-01-10", today: TODAY };
    const out = resolveInviteStartsOn("2027-01-10", recentInviter);
    expect(out.ok).toBe(true);
  });

  it("accepts a reasonable future start", () => {
    expect(resolveInviteStartsOn("2027-02-01", sarahInvites).ok).toBe(true);
  });

  it("REFUSES an absurd future date", () => {
    const out = resolveInviteStartsOn("2030-01-01", sarahInvites);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("TOO_FAR_FUTURE");
  });

  it("REFUSES malformed input rather than coercing it", () => {
    for (const bad of ["", "not-a-date", "15/01/2027", null, undefined, 20270115, {}]) {
      const out = resolveInviteStartsOn(bad, sarahInvites);
      expect(out.ok).toBe(false);
      if (!out.ok) expect(out.code).toBe("INVALID_DATE");
    }
  });

  it("REFUSES when the inviter context itself is malformed", () => {
    const out = resolveInviteStartsOn(TODAY, {
      inviterStartsOn: "nonsense",
      today: TODAY,
    });
    expect(out.ok).toBe(false);
  });

  it("exposes the bounds it enforces", () => {
    expect(INVITE_BACKDATE_MAX_DAYS).toBe(30);
    expect(INVITE_FUTURE_MAX_DAYS).toBe(365);
  });
});

describe("defaultInviteStartsOn", () => {
  it("Case D — a later joiner defaults to TODAY, not the household start", () => {
    // The sitting tenants started 1 Sep 2026. A January joiner must not inherit
    // that date, because it would hand them September's evidence.
    expect(defaultInviteStartsOn(sarahInvites)).toBe(TODAY);
  });

  it("never precedes the inviter's own start", () => {
    const futureInviter = { inviterStartsOn: "2027-03-01", today: TODAY };
    expect(defaultInviteStartsOn(futureInviter)).toBe("2027-03-01");
  });

  it("produces a date the rule itself accepts", () => {
    const d = defaultInviteStartsOn(sarahInvites);
    expect(resolveInviteStartsOn(d, sarahInvites).ok).toBe(true);
  });
});

describe("todayInLondon", () => {
  it("renders an ISO calendar date", () => {
    expect(todayInLondon(new Date("2026-06-15T12:00:00Z"))).toBe("2026-06-15");
  });

  it("uses London local time, not UTC, near midnight in BST", () => {
    // 2026-06-15T23:30Z is already 16 June in London (BST = UTC+1).
    expect(todayInLondon(new Date("2026-06-15T23:30:00Z"))).toBe("2026-06-16");
  });

  it("matches UTC in winter", () => {
    expect(todayInLondon(new Date("2026-01-15T23:30:00Z"))).toBe("2026-01-15");
  });
});
