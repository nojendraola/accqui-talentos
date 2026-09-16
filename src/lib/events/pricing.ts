// Events ticketing v1 — the deterministic money/points core.
//
// SCOPE, stated honestly: this module is ARITHMETIC. It performs no I/O, reads
// no environment, touches no database and calls no Rewards or Stripe API. It is
// NOT authority for anything:
//
//   - `availablePoints` is a number the CALLER obtained from the authoritative
//     Rewards ledger. This module never decides what a member has.
//   - the quote it returns is a PROPOSAL. Inventory, member limits, event state
//     and the real balance are re-checked server-side before money moves, and
//     the accepted breakdown is frozen onto the order at that point.
//
// Computing this in one place matters because the same numbers are produced at
// three moments that must agree exactly: the quote shown before payment, the
// per-ticket amounts frozen on the order, and the per-ticket amounts a refund
// later pays back. If those three ever disagree, a refund either short-changes
// a renter or pays out money that was never taken.
//
// THE RULE (docs/architecture/events-ticketing-v1.md, "Money and deterministic
// rounding"):
//
//   D = min( floor(P / 2), floor(A / 2), q × (R − M) )      discount, in pence
//   appliedPoints = 2 × D
//
// where q = quantity, R = regular price, M = minimum sellable price, P = points
// the member asked to spend, A = points the ledger says they have.
//
// WHY floor AND NOT round: 200 points = £1, so 2 points = 1p and an odd point
// buys nothing. Rounding up would spend a point the member did not authorise and
// hand them a fraction of a penny; rounding down leaves the odd point with them.
// `appliedPoints` is recomputed FROM the pence, never carried from the request,
// so the member is only ever debited for discount they actually received.
//
// WHY THE FLOOR PRICE IS PER-TICKET-TIMES-QUANTITY AND NOT PER-TICKET: the cap
// is on the ORDER, so points may be concentrated. Three £12/£10 tickets can take
// £6 off in total; that £6 is then spread evenly (below) rather than emptying one
// ticket to its floor and leaving the others untouched. Even spreading is what
// makes a single-ticket refund from a multi-ticket order a defensible amount.
//
// INTEGERS ONLY. Money is pence and points are points — both integers, never
// floats, because 0.1 + 0.2 is not 0.3 and a ticket price is not a place to find
// that out. Every input is checked with Number.isSafeInteger BEFORE use, and a
// non-number is REJECTED rather than coerced: Number(null) is 0 and Number("")
// is 0, so a coercing implementation reads a missing balance as "nothing
// available" — or, in the mirror-image bug, reads a missing floor as £0.00 and
// lets points take a ticket to free.

/** 200 Accqui Points = £1 (decision ACC-002's Events-specific rate, fixed by the
 *  v1 product brief). Expressed as its two halves so the derivation is visible
 *  rather than a magic `2` appearing in the arithmetic. */
export const POINTS_PER_POUND = 200;
const PENCE_PER_POUND = 100;

/** Points that buy exactly one penny of discount. Two. Everything about odd
 *  points and remainders follows from this being greater than one. */
export const POINTS_PER_PENNY = POINTS_PER_POUND / PENCE_PER_POUND;

export type PricingErrorCode =
  | "NOT_AN_INTEGER"
  | "OUT_OF_RANGE"
  | "FLOOR_ABOVE_REGULAR"
  | "TOTAL_NOT_REPRESENTABLE"
  | "RECONCILIATION_FAILED";

export interface PricingError {
  code: PricingErrorCode;
  /** The offending input, or "quote" when a computed total failed its own check. */
  field: string;
  message: string;
}

export interface QuoteRequest {
  quantity: number;
  regularPence: number;
  minimumPence: number;
  /** Points the member asked to spend. Their request, not their balance. */
  requestedPoints: number;
  /** Points the AUTHORITATIVE Rewards ledger reported. Never a client value. */
  availablePoints: number;
}

/** One ticket's frozen amounts. `ordinal` is 1-based and stable: it is the
 *  identity a refund later refers to, so it must not be re-derived from array
 *  position by any caller. */
export interface TicketLine {
  ordinal: number;
  regularPence: number;
  minimumPence: number;
  discountPence: number;
  /** regularPence − discountPence. Never below minimumPence. */
  cashPence: number;
  /** POINTS_PER_PENNY × discountPence. What this ticket costs the member in
   *  points, and exactly what a refund of this ticket must return. */
  appliedPoints: number;
}

export interface TicketQuote {
  quantity: number;
  lines: readonly TicketLine[];
  /** quantity × regularPence, before any discount. */
  regularTotalPence: number;
  discountTotalPence: number;
  /** What Stripe will be asked to collect. */
  cashTotalPence: number;
  /** What the Rewards ledger will be asked to redeem. Always even. */
  appliedPoints: number;
  /** requestedPoints − appliedPoints: points the member offered that could not
   *  be used, and must therefore NOT be debited. Surfaced so the interface can
   *  say so plainly instead of silently keeping them. */
  unusedRequestedPoints: number;
}

export type QuoteOutcome =
  | { ok: true; quote: TicketQuote }
  | { ok: false; error: PricingError };

function fail(code: PricingErrorCode, field: string, message: string): QuoteOutcome {
  return { ok: false, error: { code, field, message } };
}

/**
 * A non-negative integer that JavaScript can represent exactly. Rejects strings,
 * null, undefined, NaN, Infinity and fractions — deliberately WITHOUT coercion,
 * because every coercion here turns a missing value into a confident wrong one.
 */
function checkNonNegativeInteger(value: unknown, field: string): PricingError | null {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return { code: "NOT_AN_INTEGER", field, message: `${field} must be a number` };
  }
  if (!Number.isSafeInteger(value)) {
    return {
      code: "NOT_AN_INTEGER",
      field,
      message: `${field} must be a whole number within the safe integer range`,
    };
  }
  if (value < 0) {
    return { code: "OUT_OF_RANGE", field, message: `${field} must not be negative` };
  }
  return null;
}

/** Multiply two safe integers, returning null when the product is no longer
 *  exactly representable. `a * b` silently loses precision past 2^53, and a
 *  total that has quietly lost precision is a total that will not reconcile
 *  against the sum of its own lines. */
function safeMultiply(a: number, b: number): number | null {
  const product = a * b;
  return Number.isSafeInteger(product) ? product : null;
}

/**
 * Price a quantity of one general-admission ticket type with an optional points
 * discount.
 *
 * Returns the ACTUAL accepted breakdown, which may be smaller than what was
 * requested. The caller must show this to the customer and obtain acceptance
 * before collecting cash — a quote that silently spends fewer points than the
 * customer asked for, without saying so, is a quote they did not agree to.
 */
export function quoteTickets(request: QuoteRequest): QuoteOutcome {
  const { quantity, regularPence, minimumPence, requestedPoints, availablePoints } = request;

  for (const [field, value] of [
    ["quantity", quantity],
    ["regularPence", regularPence],
    ["minimumPence", minimumPence],
    ["requestedPoints", requestedPoints],
    ["availablePoints", availablePoints],
  ] as const) {
    const error = checkNonNegativeInteger(value, field);
    if (error) return { ok: false, error };
  }

  if (quantity < 1) {
    return fail("OUT_OF_RANGE", "quantity", "quantity must be at least 1");
  }
  // A floor above the regular price is not a pricing edge case, it is a
  // misconfigured event: it would make q × (R − M) negative and turn the
  // discount cap into a surcharge. Refuse rather than clamp, so the event gets
  // fixed instead of quietly selling at a price nobody chose.
  if (minimumPence > regularPence) {
    return fail(
      "FLOOR_ABOVE_REGULAR",
      "minimumPence",
      "minimumPence must not exceed regularPence",
    );
  }

  const regularTotalPence = safeMultiply(quantity, regularPence);
  const maxDiscountPence = safeMultiply(quantity, regularPence - minimumPence);
  if (regularTotalPence === null || maxDiscountPence === null) {
    return fail(
      "TOTAL_NOT_REPRESENTABLE",
      "quantity",
      "quantity and regularPence produce a total outside the safe integer range",
    );
  }

  // D = min(what they asked for, what they have, what the floors allow).
  const discountTotalPence = Math.min(
    Math.floor(requestedPoints / POINTS_PER_PENNY),
    Math.floor(availablePoints / POINTS_PER_PENNY),
    maxDiscountPence,
  );

  // Spread D evenly by ordinal; the first `remainder` tickets carry one extra
  // penny. Deterministic and stable, so the same order re-priced later — or a
  // refund calculated months afterwards — assigns the identical penny to the
  // identical ticket.
  const basePence = Math.floor(discountTotalPence / quantity);
  const remainder = discountTotalPence % quantity;

  const lines: TicketLine[] = [];
  for (let index = 0; index < quantity; index += 1) {
    const discountPence = basePence + (index < remainder ? 1 : 0);
    lines.push({
      ordinal: index + 1,
      regularPence,
      minimumPence,
      discountPence,
      cashPence: regularPence - discountPence,
      appliedPoints: discountPence * POINTS_PER_PENNY,
    });
  }

  const appliedPoints = discountTotalPence * POINTS_PER_PENNY;
  const quote: TicketQuote = {
    quantity,
    lines,
    regularTotalPence,
    discountTotalPence,
    cashTotalPence: regularTotalPence - discountTotalPence,
    appliedPoints,
    unusedRequestedPoints: requestedPoints - appliedPoints,
  };

  // Defence in depth: re-derive every total from the lines and refuse to emit a
  // quote that does not add up. This is cheap, and the failure it prevents —
  // a customer charged a total that is not the sum of the amounts frozen on
  // their tickets — is not something to discover during a refund.
  const problems = reconcileQuote(quote);
  if (problems.length > 0) {
    return fail("RECONCILIATION_FAILED", "quote", problems.join("; "));
  }

  return { ok: true, quote };
}

/**
 * Independently re-derive a quote's totals from its lines and report every way
 * they disagree. Returns an empty array when the quote is internally consistent.
 *
 * Deliberately written WITHOUT reusing quoteTickets' arithmetic: a check that
 * repeats the implementation confirms only that the code is self-consistent,
 * which it would be even if the rule itself were wrong. This sums what is
 * actually on the lines and compares that to what the quote claims.
 *
 * Exported because the same check belongs at the boundaries — when an accepted
 * quote is frozen onto an order, and when a refund is computed from that frozen
 * order — not only here.
 */
export function reconcileQuote(quote: TicketQuote): string[] {
  const problems: string[] = [];

  if (quote.lines.length !== quote.quantity) {
    problems.push(`quantity ${quote.quantity} does not match ${quote.lines.length} line(s)`);
    // Every remaining check reads the lines, so stop before reporting a cascade
    // of consequences of this one fault.
    return problems;
  }

  let discountSum = 0;
  let cashSum = 0;
  let pointsSum = 0;

  quote.lines.forEach((line, index) => {
    if (line.ordinal !== index + 1) {
      problems.push(`line ${index + 1} has ordinal ${line.ordinal}`);
    }
    if (line.discountPence < 0) {
      problems.push(`line ${line.ordinal} has a negative discount`);
    }
    // The floor is the whole point of the cap. If a single line breaches it the
    // order is unsellable, however well the totals add up.
    if (line.cashPence < line.minimumPence) {
      problems.push(
        `line ${line.ordinal} cash ${line.cashPence} is below its floor ${line.minimumPence}`,
      );
    }
    if (line.cashPence !== line.regularPence - line.discountPence) {
      problems.push(`line ${line.ordinal} cash does not equal regular minus discount`);
    }
    if (line.appliedPoints !== line.discountPence * POINTS_PER_PENNY) {
      problems.push(`line ${line.ordinal} points do not match its discount`);
    }
    discountSum += line.discountPence;
    cashSum += line.cashPence;
    pointsSum += line.appliedPoints;
  });

  // Even distribution: no two tickets in one order may differ by more than the
  // single penny the remainder rule allows. A wider spread means one ticket
  // absorbed the discount, which breaks per-ticket refund fairness.
  const discounts = quote.lines.map((line) => line.discountPence);
  const spread = Math.max(...discounts) - Math.min(...discounts);
  if (spread > 1) {
    problems.push(`per-ticket discount spread is ${spread} pence`);
  }

  if (discountSum !== quote.discountTotalPence) {
    problems.push(`line discounts sum to ${discountSum}, not ${quote.discountTotalPence}`);
  }
  if (cashSum !== quote.cashTotalPence) {
    problems.push(`line cash sums to ${cashSum}, not ${quote.cashTotalPence}`);
  }
  if (pointsSum !== quote.appliedPoints) {
    problems.push(`line points sum to ${pointsSum}, not ${quote.appliedPoints}`);
  }
  if (quote.cashTotalPence + quote.discountTotalPence !== quote.regularTotalPence) {
    problems.push("cash plus discount does not equal the regular total");
  }
  if (quote.appliedPoints !== quote.discountTotalPence * POINTS_PER_PENNY) {
    problems.push("applied points do not match the discount total");
  }
  if (quote.unusedRequestedPoints < 0) {
    problems.push("more points were applied than were requested");
  }

  return problems;
}

/**
 * The most points that can apply to a basket of `quantity` tickets, given the
 * member's AVAILABLE balance. Shown separately from the balance, so a customer
 * can tell "you have 2,470" from "this order can use 400".
 *
 * Bounded by both, never rounded up:
 *   * the price floors — each ticket may come down to minimumPence and no
 *     further, so quantity × (regular − minimum) pence × POINTS_PER_PENNY;
 *   * the balance, rounded DOWN to a whole penny's worth (an odd point cannot
 *     buy anything and is never taken).
 *
 * Invalid input yields 0 rather than a guess; quoteTickets is still the rule
 * that prices the order and refuses bad input loudly.
 */
export function maxApplicablePoints(
  quantity: number,
  regularPence: number,
  minimumPence: number,
  availablePoints: number,
): number {
  for (const value of [quantity, regularPence, minimumPence, availablePoints]) {
    if (!Number.isSafeInteger(value) || value < 0) return 0;
  }
  if (quantity < 1 || minimumPence > regularPence) return 0;
  const byFloors = quantity * (regularPence - minimumPence) * POINTS_PER_PENNY;
  if (!Number.isSafeInteger(byFloors)) return 0;
  const byBalance = availablePoints - (availablePoints % POINTS_PER_PENNY);
  return Math.min(byFloors, byBalance);
}

/** Consecutive ticket lines with identical amounts, collapsed. The discount
 *  distribution gives at most two distinct amounts (base, and base + 1p), so a
 *  basket of any size summarises to one or two rows instead of one per ticket. */
export interface TicketLineGroup {
  firstOrdinal: number;
  lastOrdinal: number;
  count: number;
  cashPence: number;
  discountPence: number;
  appliedPoints: number;
}

export function groupTicketLines(
  lines: readonly { ordinal: number; cashPence: number; discountPence: number; appliedPoints: number }[],
): TicketLineGroup[] {
  const groups: TicketLineGroup[] = [];
  for (const line of lines) {
    const last = groups[groups.length - 1];
    if (last && last.cashPence === line.cashPence && last.appliedPoints === line.appliedPoints
        && last.lastOrdinal + 1 === line.ordinal) {
      last.lastOrdinal = line.ordinal;
      last.count += 1;
    } else {
      groups.push({ firstOrdinal: line.ordinal, lastOrdinal: line.ordinal, count: 1,
        cashPence: line.cashPence, discountPence: line.discountPence, appliedPoints: line.appliedPoints });
    }
  }
  return groups;
}
