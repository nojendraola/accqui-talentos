// Order pricing: the discount rule, the per-ticket distribution, and the three
// separate reasons an otherwise-valid order can still be refused.
//
// DUPLICATION, ACKNOWLEDGED. `src/lib/events/pricing.ts` in the TalentOS app
// implements the same rule for the browser. This service cannot import it (it
// is TypeScript in another package, and the service deliberately has one
// runtime dependency), so the rule exists twice.
//
// What makes that survivable is that neither copy is trusted. The database
// CHECKs in 003 re-state the rule structurally —
//   discount_pence * 2 = points_applied
//   payable_pence = regular_pence * quantity - discount_pence
//   payable_pence >= minimum_pence * quantity
// — so a drift between the two copies cannot write an order that breaks the
// rule. It could only produce a different, still-valid distribution, and the
// tests pin the worked examples both copies must agree on.
//
// The SERVER's numbers are authoritative. A quote arriving from a browser is a
// claim about what the customer was shown, never an instruction about what to
// charge; it is recomputed here and the client's figures are compared, not used.

/** 200 points = £1. */
export const POINTS_PER_POUND = 200;
export const POINTS_PER_PENNY = 2;

export class PricingRefusedError extends Error {
  constructor(message, code, details) {
    super(message);
    this.name = "PricingRefusedError";
    this.httpStatus = 409;
    this.code = code;
    if (details) this.details = details;
  }
}

/**
 * The development payment floor.
 *
 * NOT A CLAIM ABOUT ANY PAYMENT PROVIDER. No provider has been chosen and no
 * account exists, so this is a placeholder that exists to keep the two
 * refusals — "we do not support a zero-cash order" and "this cash amount is
 * too small to charge" — visibly SEPARATE while the policy is undecided.
 * A positive price floor on an event does not imply a chargeable amount, and
 * collapsing the two would let a settled floor rule quietly answer an unsettled
 * payments question.
 */
export const DEVELOPMENT_PAYMENT_MINIMUM_PENCE = 30;

export function paymentMinimumPence(env = process.env) {
  const raw = env.EVENTS_PAYMENT_MINIMUM_PENCE;
  if (raw === undefined) return DEVELOPMENT_PAYMENT_MINIMUM_PENCE;
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 0 || String(value) !== raw.trim()) {
    throw new Error("EVENTS_PAYMENT_MINIMUM_PENCE must be a non-negative whole number of pence");
  }
  return value;
}

function whole(value, field) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new PricingRefusedError(`${field} must be a whole, non-negative number`, "invalid_request");
  }
  return value;
}

/**
 * Compute an order's per-ticket amounts.
 *
 * D = min( floor(requestedPoints / 2), floor(spendablePoints / 2), q * (R - M) )
 * and `appliedPoints = 2 * D`, so a customer is never charged for points that
 * bought nothing. The remainder is distributed by ticket ordinal: the first
 * `D mod q` tickets take one extra penny, which is deterministic and therefore
 * reproducible when a single ticket is refunded a year later.
 */
export function priceOrder({ quantity, regularPence, minimumPence, requestedPoints, spendablePoints }) {
  whole(quantity, "quantity");
  whole(regularPence, "regularPence");
  whole(minimumPence, "minimumPence");
  whole(requestedPoints, "requestedPoints");
  whole(spendablePoints, "spendablePoints");
  if (quantity < 1) throw new PricingRefusedError("quantity must be at least 1", "invalid_request");
  if (minimumPence > regularPence) {
    throw new PricingRefusedError("The event floor is above its price", "floor_above_regular");
  }

  const ceilingPence = quantity * (regularPence - minimumPence);
  const discountTotalPence = Math.min(
    Math.floor(requestedPoints / POINTS_PER_PENNY),
    Math.floor(spendablePoints / POINTS_PER_PENNY),
    ceilingPence,
  );
  const basePence = Math.floor(discountTotalPence / quantity);
  const remainder = discountTotalPence % quantity;

  const lines = [];
  for (let i = 0; i < quantity; i += 1) {
    const discount = basePence + (i < remainder ? 1 : 0);
    lines.push({
      ordinal: i + 1,
      regularPence,
      minimumPence,
      discountPence: discount,
      pointsApplied: discount * POINTS_PER_PENNY,
      payablePence: regularPence - discount,
    });
  }

  const order = {
    quantity,
    regularPence,
    minimumPence,
    discountPence: discountTotalPence,
    pointsApplied: discountTotalPence * POINTS_PER_PENNY,
    payablePence: quantity * regularPence - discountTotalPence,
    lines,
  };

  // Re-derive from the lines rather than trusting the arithmetic above. If the
  // two disagree the order is refused, not rounded into agreement.
  const problems = reconcileOrder(order);
  if (problems.length > 0) {
    throw new PricingRefusedError(`Order pricing did not reconcile: ${problems.join("; ")}`, "reconciliation_failed");
  }
  return order;
}

/** Independent check of a priced order, deriving every total from the lines. */
export function reconcileOrder(order) {
  const problems = [];
  if (order.lines.length !== order.quantity) problems.push("line count does not match quantity");
  const sum = (f) => order.lines.reduce((t, l) => t + l[f], 0);
  if (sum("discountPence") !== order.discountPence) problems.push("line discounts do not sum to the order discount");
  if (sum("payablePence") !== order.payablePence) problems.push("line amounts do not sum to the order total");
  if (sum("pointsApplied") !== order.pointsApplied) problems.push("line points do not sum to the order points");
  if (order.pointsApplied !== order.discountPence * POINTS_PER_PENNY) problems.push("points and pence disagree");
  for (const line of order.lines) {
    if (line.payablePence < line.minimumPence) problems.push(`ticket ${line.ordinal} is below the floor`);
    if (line.payablePence !== line.regularPence - line.discountPence) problems.push(`ticket ${line.ordinal} does not total`);
    if (line.pointsApplied !== line.discountPence * POINTS_PER_PENNY) problems.push(`ticket ${line.ordinal} points disagree`);
  }
  const ordinals = order.lines.map((l) => l.ordinal).join(",");
  const expected = order.lines.map((_, i) => i + 1).join(",");
  if (ordinals !== expected) problems.push("ticket ordinals are not 1..quantity in order");
  return problems;
}

/**
 * The three reasons a correctly-priced order can still be refused, kept apart
 * on purpose.
 *
 * 1. FLOOR — the event's own minimum. Settled policy, enforced here and by the
 *    `orders_floor_respected` CHECK. `priceOrder` cannot produce a breach, so
 *    reaching this means a caller supplied its own figures.
 * 2. ZERO CASH — the order needs no payment at all. NOT a payments question and
 *    NOT answered by the floor: an event whose floor is £0 can legitimately
 *    price to nothing, and whether Accqui sells a ticket for points alone is an
 *    UNDECIDED commercial policy. Refused, explicitly, until it is decided.
 * 3. BELOW PAYMENT MINIMUM — a positive amount too small to charge. A different
 *    problem with a different owner: the floor is Accqui's rule, this is the
 *    provider's.
 */
export function assessChargeability(order, options = {}) {
  const minimum = options.paymentMinimumPence ?? DEVELOPMENT_PAYMENT_MINIMUM_PENCE;

  if (order.payablePence < order.minimumPence * order.quantity) {
    throw new PricingRefusedError(
      "This order would fall below the event's minimum price", "below_event_floor");
  }
  if (order.payablePence === 0) {
    throw new PricingRefusedError(
      "Tickets cannot currently be bought with points alone. Accqui's zero-cash policy is not settled, "
      + "so this case is deliberately unavailable rather than guessed at.",
      "zero_cash_unsupported");
  }
  if (order.payablePence < minimum) {
    throw new PricingRefusedError(
      `The remaining amount is below the smallest payment that can be taken (${minimum}p). `
      + "This is a payment-processing limit and is separate from the event's minimum price.",
      "below_payment_minimum");
  }
  return order;
}
