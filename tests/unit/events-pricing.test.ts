// Events ticket pricing — the arithmetic that decides what a renter is charged.
//
// ── WHAT THESE TESTS ARE ACTUALLY GUARDING ──────────────────────────────────
// Three separate classes of bug, none of which a "happy path returns a number"
// assertion would catch:
//
//  1. ROUNDING THAT SPENDS POINTS NOBODY AUTHORISED. 2 points = 1p, so an odd
//     point is unspendable. An implementation using Math.round instead of
//     Math.floor debits a point for nothing. The odd-points tests below assert
//     the EXACT applied figure, not that a discount "roughly" appeared.
//
//  2. COERCION TURNING A MISSING VALUE INTO A CONFIDENT WRONG ONE. Number(null)
//     is 0 and Number("") is 0. A missing balance would read as "no points",
//     which looks safe; a missing FLOOR would read as £0.00 and let points take
//     a ticket to free. So the validation tests pass the non-numbers directly
//     and assert refusal, rather than checking a happy path with good inputs.
//
//  3. TOTALS THAT DO NOT EQUAL THE SUM OF THE TICKETS. The customer is charged
//     the total; a refund pays back per-ticket amounts. If those two ever
//     disagree, the discrepancy surfaces as money, months later. Every
//     constructed quote here is put through reconcileQuote, and reconcileQuote
//     itself is tested against deliberately corrupted quotes so that a version
//     of it that returns [] unconditionally would fail.
//
// Nothing here reaches a network, a database, Rewards or Stripe. This module
// has no I/O to mock, which is the reason it was built separately first.

import { describe, expect, it } from "vitest";
import {
  groupTicketLines,
  maxApplicablePoints,
  POINTS_PER_PENNY,
  POINTS_PER_POUND,
  quoteTickets,
  reconcileQuote,
  type QuoteRequest,
  type TicketQuote,
} from "@/lib/events/pricing";

/** The worked example used throughout the product brief: £12 on sale, £10 floor,
 *  so at most £2 of points may come off each ticket. */
const TWELVE_POUND_TICKET = { regularPence: 1200, minimumPence: 1000 } as const;

/** More points than any test needs, so a case exercises the floor or the request
 *  cap rather than accidentally testing the balance cap. */
const PLENTY = 10_000_000;

function quote(overrides: Partial<QuoteRequest> = {}): TicketQuote {
  const outcome = quoteTickets({
    quantity: 1,
    ...TWELVE_POUND_TICKET,
    requestedPoints: 0,
    availablePoints: PLENTY,
    ...overrides,
  });
  if (!outcome.ok) {
    throw new Error(`expected a quote, got ${outcome.error.code}: ${outcome.error.message}`);
  }
  // Every quote produced in this file is reconciled, so no assertion below can
  // pass against internally inconsistent numbers.
  expect(reconcileQuote(outcome.quote)).toEqual([]);
  return outcome.quote;
}

function errorOf(request: QuoteRequest) {
  const outcome = quoteTickets(request);
  if (outcome.ok) throw new Error("expected validation to fail, but a quote was returned");
  return outcome.error;
}

describe("the points rate", () => {
  it("is 200 points to the pound, which is 2 points to the penny", () => {
    // Every rounding behaviour in this module follows from POINTS_PER_PENNY
    // being greater than 1. If this constant ever became 1, odd points would
    // cease to exist and half these tests would become vacuous.
    expect(POINTS_PER_POUND).toBe(200);
    expect(POINTS_PER_PENNY).toBe(2);
  });
});

describe("the worked examples from the product brief", () => {
  it("takes at most 400 points off one £12/£10 ticket, leaving £10 to pay", () => {
    const result = quote({ requestedPoints: PLENTY });
    expect(result.appliedPoints).toBe(400);
    expect(result.cashTotalPence).toBe(1000);
  });

  it("takes at most 1,200 points off three such tickets, leaving £30 to pay", () => {
    const result = quote({ quantity: 3, requestedPoints: PLENTY });
    expect(result.appliedPoints).toBe(1200);
    expect(result.cashTotalPence).toBe(3000);
  });

  it("charges £33 for three tickets when only 600 points are spent", () => {
    const result = quote({ quantity: 3, requestedPoints: 600 });
    expect(result.appliedPoints).toBe(600);
    expect(result.cashTotalPence).toBe(3300);
  });

  it("applies 400 of 401 requested points, keeping the odd one", () => {
    const result = quote({ requestedPoints: 401 });
    expect(result.appliedPoints).toBe(400);
    expect(result.unusedRequestedPoints).toBe(1);
    expect(result.cashTotalPence).toBe(1000);
  });

  it("applies 398 of 399 requested points, charging £10.01", () => {
    const result = quote({ requestedPoints: 399 });
    expect(result.appliedPoints).toBe(398);
    expect(result.cashTotalPence).toBe(1001);
  });

  it("gives discounts of [1, 0, 0] pence when 2 points are spread over 3 tickets", () => {
    const result = quote({ quantity: 3, requestedPoints: 2 });
    expect(result.lines.map((line) => line.discountPence)).toEqual([1, 0, 0]);
    expect(result.appliedPoints).toBe(2);
    expect(result.cashTotalPence).toBe(3599);
  });
});

describe("the price floor", () => {
  it("caps the discount at quantity × (regular − minimum), however many points are offered", () => {
    const result = quote({ quantity: 4, requestedPoints: Number.MAX_SAFE_INTEGER - 1 });
    // 4 tickets × £2 of headroom = £8, and not a penny more.
    expect(result.discountTotalPence).toBe(800);
    expect(result.lines.every((line) => line.cashPence === 1000)).toBe(true);
  });

  it("never lets any single ticket fall below its floor", () => {
    // The cap is on the ORDER, so points may concentrate. Even spreading is what
    // keeps every individual ticket legal, and this asserts it per line rather
    // than trusting the total.
    for (let quantity = 1; quantity <= 12; quantity += 1) {
      const result = quote({ quantity, requestedPoints: PLENTY });
      for (const line of result.lines) {
        expect(line.cashPence).toBeGreaterThanOrEqual(line.minimumPence);
      }
    }
  });

  it("allows a ticket to reach exactly its floor but not pass it", () => {
    const result = quote({ requestedPoints: PLENTY });
    expect(result.lines[0]!.cashPence).toBe(1000);
  });

  it("applies nothing when the floor equals the regular price", () => {
    // A ticket with no headroom is not an error — it is a ticket points cannot
    // discount. It must quote cleanly at full price rather than fail.
    const result = quote({ minimumPence: 1200, requestedPoints: PLENTY });
    expect(result.discountTotalPence).toBe(0);
    expect(result.appliedPoints).toBe(0);
    expect(result.cashTotalPence).toBe(1200);
    expect(result.unusedRequestedPoints).toBe(PLENTY);
  });

  it("refuses an event whose floor is above its regular price", () => {
    // Clamping here would turn a misconfigured event into a silently discounted
    // one. Refusing forces the event to be fixed.
    expect(
      errorOf({
        quantity: 1,
        regularPence: 1000,
        minimumPence: 1200,
        requestedPoints: 0,
        availablePoints: PLENTY,
      }).code,
    ).toBe("FLOOR_ABOVE_REGULAR");
  });
});

describe("the authoritative balance", () => {
  it("caps the discount at the balance even when more was requested", () => {
    const result = quote({ quantity: 3, requestedPoints: PLENTY, availablePoints: 500 });
    expect(result.appliedPoints).toBe(500);
    expect(result.cashTotalPence).toBe(3600 - 250);
  });

  it("keeps the odd point when the balance itself is odd", () => {
    const result = quote({ quantity: 3, requestedPoints: PLENTY, availablePoints: 501 });
    expect(result.appliedPoints).toBe(500);
  });

  it("applies nothing when the balance is zero", () => {
    const result = quote({ requestedPoints: PLENTY, availablePoints: 0 });
    expect(result.appliedPoints).toBe(0);
    expect(result.cashTotalPence).toBe(1200);
  });

  it("never applies more points than were requested or than are available", () => {
    for (const requestedPoints of [0, 1, 2, 3, 399, 400, 401, 1199, 1200, 5000]) {
      for (const availablePoints of [0, 1, 250, 399, 700, 1200, PLENTY]) {
        const result = quote({ quantity: 3, requestedPoints, availablePoints });
        expect(result.appliedPoints).toBeLessThanOrEqual(requestedPoints);
        expect(result.appliedPoints).toBeLessThanOrEqual(availablePoints);
      }
    }
  });
});

describe("odd and unusable points", () => {
  it("never debits an odd point, at any request size", () => {
    for (let requestedPoints = 0; requestedPoints <= 41; requestedPoints += 1) {
      const result = quote({ requestedPoints });
      expect(result.appliedPoints % POINTS_PER_PENNY).toBe(0);
      expect(result.appliedPoints).toBeLessThanOrEqual(requestedPoints);
      // The unusable remainder is 1 for an odd request and 0 for an even one,
      // right up until the floor starts capping it.
      expect(result.unusedRequestedPoints).toBe(requestedPoints - result.appliedPoints);
    }
  });

  it("reports every requested point that could not be used", () => {
    // 5,000 points offered, only 400 usable against one £12/£10 ticket. The
    // other 4,600 must be reported as unused — and therefore never debited —
    // rather than quietly disappearing into the order.
    const result = quote({ requestedPoints: 5000 });
    expect(result.appliedPoints).toBe(400);
    expect(result.unusedRequestedPoints).toBe(4600);
  });
});

describe("per-ticket distribution", () => {
  it("gives the first `remainder` tickets one extra penny, in ordinal order", () => {
    // 7 pence over 3 tickets: base 2, remainder 1 → [3, 2, 2].
    const result = quote({ quantity: 3, requestedPoints: 14 });
    expect(result.discountTotalPence).toBe(7);
    expect(result.lines.map((line) => line.discountPence)).toEqual([3, 2, 2]);
  });

  it("spreads evenly when the discount divides exactly", () => {
    const result = quote({ quantity: 4, requestedPoints: 800 });
    expect(result.lines.map((line) => line.discountPence)).toEqual([100, 100, 100, 100]);
  });

  it("numbers tickets from 1 and never repeats an ordinal", () => {
    // The ordinal is what a refund refers to. Array position is not a stable
    // identity once lines are stored and re-read, so it is asserted explicitly.
    const result = quote({ quantity: 5, requestedPoints: 333 });
    expect(result.lines.map((line) => line.ordinal)).toEqual([1, 2, 3, 4, 5]);
  });

  it("keeps every pair of tickets within one penny of each other", () => {
    for (let quantity = 1; quantity <= 9; quantity += 1) {
      for (let requestedPoints = 0; requestedPoints <= 60; requestedPoints += 7) {
        const discounts = quote({ quantity, requestedPoints }).lines.map((l) => l.discountPence);
        expect(Math.max(...discounts) - Math.min(...discounts)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("matches each line's points to its own pence, so a single-ticket refund is exact", () => {
    const result = quote({ quantity: 3, requestedPoints: 14 });
    expect(result.lines.map((line) => line.appliedPoints)).toEqual([6, 4, 4]);
    // The order's points are exactly the sum of the tickets' points: refunding
    // all three must return precisely what was redeemed, with nothing stranded.
    const summed = result.lines.reduce((total, line) => total + line.appliedPoints, 0);
    expect(summed).toBe(result.appliedPoints);
  });
});

describe("input validation", () => {
  const base: QuoteRequest = {
    quantity: 1,
    ...TWELVE_POUND_TICKET,
    requestedPoints: 0,
    availablePoints: PLENTY,
  };
  const fields = [
    "quantity",
    "regularPence",
    "minimumPence",
    "requestedPoints",
    "availablePoints",
  ] as const;

  // The dangerous inputs are the ones a coercing implementation ACCEPTS:
  // Number(null) and Number("") are both 0, Number("400") is 400. Each must be
  // refused as a non-number rather than silently becoming authority.
  const nonNumbers = [null, undefined, "400", "", [], {}, true, NaN];

  for (const field of fields) {
    for (const value of nonNumbers) {
      it(`refuses ${JSON.stringify(value) ?? "undefined"} for ${field} instead of coercing it`, () => {
        expect(errorOf({ ...base, [field]: value } as unknown as QuoteRequest).code).toBe(
          "NOT_AN_INTEGER",
        );
      });
    }

    it(`refuses a fractional ${field}`, () => {
      expect(errorOf({ ...base, [field]: 1.5 }).code).toBe("NOT_AN_INTEGER");
    });

    it(`refuses an infinite ${field}`, () => {
      expect(errorOf({ ...base, [field]: Infinity }).code).toBe("NOT_AN_INTEGER");
    });

    it(`refuses a ${field} beyond the safe integer range`, () => {
      // 2^53 and above, integer arithmetic stops being exact. A total that has
      // lost precision cannot reconcile against its own lines.
      expect(errorOf({ ...base, [field]: Number.MAX_SAFE_INTEGER + 2 }).code).toBe(
        "NOT_AN_INTEGER",
      );
    });

    it(`refuses a negative ${field}`, () => {
      expect(errorOf({ ...base, [field]: -1 }).code).toBe("OUT_OF_RANGE");
    });

    it(`names ${field} in the error it returns`, () => {
      expect(errorOf({ ...base, [field]: -1 }).field).toBe(field);
    });
  }

  it("refuses a quantity of zero", () => {
    expect(errorOf({ ...base, quantity: 0 }).code).toBe("OUT_OF_RANGE");
  });

  it("refuses a quantity whose total price would lose precision", () => {
    // Each input is individually a safe integer; their product is not. Checked
    // rather than assumed, because `a * b` fails silently past 2^53.
    expect(
      errorOf({ ...base, quantity: Number.MAX_SAFE_INTEGER - 1, regularPence: 1200 }).code,
    ).toBe("TOTAL_NOT_REPRESENTABLE");
  });

  it("accepts a free event with a zero floor", () => {
    // 0 is a legitimate price, and must not be confused with the missing values
    // rejected above.
    const result = quote({ regularPence: 0, minimumPence: 0, requestedPoints: PLENTY });
    expect(result.cashTotalPence).toBe(0);
    expect(result.appliedPoints).toBe(0);
  });
});

describe("reconciliation", () => {
  it("accepts a quote this module produced", () => {
    expect(reconcileQuote(quote({ quantity: 3, requestedPoints: 777 }))).toEqual([]);
  });

  // Each case below corrupts ONE field of a good quote. If reconcileQuote were
  // replaced by `() => []` — or by a check that merely repeated the original
  // arithmetic — every one of these would fail, which is the point.
  const corruptions: ReadonlyArray<readonly [string, (q: TicketQuote) => TicketQuote]> = [
    [
      "a cash total that is not the sum of the lines",
      (q) => ({ ...q, cashTotalPence: q.cashTotalPence + 1 }),
    ],
    [
      "a discount total that is not the sum of the lines",
      (q) => ({ ...q, discountTotalPence: q.discountTotalPence + 1 }),
    ],
    [
      "applied points that do not match the discount",
      (q) => ({ ...q, appliedPoints: q.appliedPoints + 2 }),
    ],
    [
      "a line whose cash falls below its floor",
      (q) => ({
        ...q,
        lines: q.lines.map((line, index) =>
          index === 0 ? { ...line, cashPence: line.minimumPence - 1 } : line,
        ),
      }),
    ],
    [
      "a line whose points do not match its own pence",
      (q) => ({
        ...q,
        lines: q.lines.map((line, index) =>
          index === 0 ? { ...line, appliedPoints: line.appliedPoints + 2 } : line,
        ),
      }),
    ],
    [
      "a duplicated ordinal",
      (q) => ({ ...q, lines: q.lines.map((line) => ({ ...line, ordinal: 1 })) }),
    ],
    ["a missing line", (q) => ({ ...q, lines: q.lines.slice(1) })],
    [
      "one ticket carrying the whole discount",
      (q) => ({
        ...q,
        lines: q.lines.map((line, index) =>
          index === 0
            ? {
                ...line,
                discountPence: q.discountTotalPence,
                cashPence: line.regularPence - q.discountTotalPence,
                appliedPoints: q.discountTotalPence * POINTS_PER_PENNY,
              }
            : {
                ...line,
                discountPence: 0,
                cashPence: line.regularPence,
                appliedPoints: 0,
              },
        ),
      }),
    ],
    [
      "more points applied than were requested",
      (q) => ({ ...q, unusedRequestedPoints: -2 }),
    ],
  ];

  for (const [description, corrupt] of corruptions) {
    it(`rejects ${description}`, () => {
      const good = quote({ quantity: 3, requestedPoints: 500 });
      expect(reconcileQuote(corrupt(good)).length).toBeGreaterThan(0);
    });
  }

  it("reports the line-count fault alone rather than a cascade from it", () => {
    const good = quote({ quantity: 3, requestedPoints: 500 });
    expect(reconcileQuote({ ...good, lines: good.lines.slice(1) })).toHaveLength(1);
  });
});

describe("invariants across a broad sweep of inputs", () => {
  it("holds for every combination of quantity, price, floor and points tried", () => {
    // Not a proof, but wide enough that an off-by-one in the remainder rule or
    // the floor cap shows up somewhere in the grid rather than only at the
    // hand-picked examples above.
    for (const quantity of [1, 2, 3, 5, 8, 13]) {
      for (const regularPence of [0, 1, 99, 500, 1200, 9999]) {
        for (const minimumPence of [0, 1, 500, 1200]) {
          if (minimumPence > regularPence) continue;
          for (const requestedPoints of [0, 1, 3, 199, 401, 1200, 99_999]) {
            for (const availablePoints of [0, 7, 401, 2500, PLENTY]) {
              const result = quote({
                quantity,
                regularPence,
                minimumPence,
                requestedPoints,
                availablePoints,
              });

              expect(reconcileQuote(result)).toEqual([]);
              expect(result.appliedPoints).toBeLessThanOrEqual(requestedPoints);
              expect(result.appliedPoints).toBeLessThanOrEqual(availablePoints);
              expect(result.appliedPoints % POINTS_PER_PENNY).toBe(0);
              expect(result.discountTotalPence).toBeLessThanOrEqual(
                quantity * (regularPence - minimumPence),
              );
              expect(result.cashTotalPence).toBeGreaterThanOrEqual(quantity * minimumPence);
              expect(result.unusedRequestedPoints).toBeGreaterThanOrEqual(0);
            }
          }
        }
      }
    }
  });
});

describe("maximum applicable points for a basket", () => {
  it("is bounded by the price floors, separately from the balance", () => {
    // 3 × (£12 − £10) = 600p of headroom = 1,200 points, whatever the balance.
    expect(maxApplicablePoints(3, 1200, 1000, 2470)).toBe(1200);
    expect(maxApplicablePoints(1, 1200, 1000, 2470)).toBe(400);
  });

  it("is bounded by the available balance, rounded down to a usable even number", () => {
    expect(maxApplicablePoints(3, 1200, 1000, 70)).toBe(70);
    expect(maxApplicablePoints(3, 1200, 1000, 71)).toBe(70);
    expect(maxApplicablePoints(3, 1200, 1000, 1)).toBe(0);
  });

  it("agrees with the quote: requesting the maximum applies exactly the maximum", () => {
    for (const [q, r, m, a] of [[3, 1200, 1000, 2470], [2, 1200, 1000, 471], [55, 1500, 1000, 100000], [1, 1000, 1000, 500]]) {
      const max = maxApplicablePoints(q, r, m, a);
      const outcome = quoteTickets({ quantity: q, regularPence: r, minimumPence: m, requestedPoints: max, availablePoints: a });
      expect(outcome.ok).toBe(true);
      if (outcome.ok) expect(outcome.quote.appliedPoints).toBe(max);
    }
  });

  it("is zero for input it cannot price, rather than a guess", () => {
    expect(maxApplicablePoints(0, 1200, 1000, 2470)).toBe(0);
    expect(maxApplicablePoints(2, 1000, 1200, 2470)).toBe(0);
    expect(maxApplicablePoints(2, 1200, 1000, Number.NaN)).toBe(0);
    expect(maxApplicablePoints(2, 1200, 1000, -2)).toBe(0);
  });
});

describe("grouping ticket lines for display", () => {
  it("collapses a large basket to at most two rows and keeps every ticket counted", () => {
    const outcome = quoteTickets({ quantity: 55, regularPence: 1200, minimumPence: 1000, requestedPoints: 1001 * 2, availablePoints: 100000 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const groups = groupTicketLines(outcome.quote.lines);
    expect(groups.length).toBeLessThanOrEqual(2);
    expect(groups.reduce((n, g) => n + g.count, 0)).toBe(55);
    expect(groups.reduce((n, g) => n + g.count * g.appliedPoints, 0)).toBe(outcome.quote.appliedPoints);
    expect(groups[0].firstOrdinal).toBe(1);
    expect(groups[groups.length - 1].lastOrdinal).toBe(55);
  });
});
