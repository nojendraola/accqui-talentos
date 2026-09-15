// The Rewards points seam.
//
// The Rewards service in accqui-mobile owns points. This service must never own
// them, never cache a balance and never write one. That leaves exactly one
// honest shape for today: a seam with two implementations, one of which refuses
// to run and says why.
//
// THE PRODUCTION ADAPTER DOES NOT WORK, AND THAT IS THE POINT. The five
// operations it would call are a PROPOSAL (accqui-mobile PR #5,
// docs/cto/EVENTS_POINTS_API_V1.md) — no route, table or migration implements
// them. A production adapter that silently fell back to the development one
// would let a real member spend points that no ledger recorded. So it throws,
// and the failure names the dependency.
//
// NO SECOND MUTABLE POINTS BALANCE. The development adapter keeps its stand-in
// balances IN MEMORY, in this process, and loses them on restart. That is not a
// gap to be fixed by persisting them — persisting them is precisely the thing
// the architecture forbids. A balance in the ticketing database would be a
// second authority, and the first thing a second authority does is disagree
// with the first.

import { randomUUID } from "node:crypto";

export class RewardsUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = "RewardsUnavailableError";
    this.httpStatus = 503;
    this.code = "rewards_unavailable";
  }
}

export class RewardsRefusedError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "RewardsRefusedError";
    this.httpStatus = 409;
    this.code = code;
  }
}

/** 200 points = £1, so two points buy one penny. Duplicated from the pricing
 *  module deliberately: this file cannot import from the Next.js app, and a
 *  silent disagreement would be caught by the database CHECK
 *  `discount_pence * 2 = points_applied` before it could reach an order. */
export const POINTS_PER_PENNY = 2;

export function createProductionRewardsAdapter() {
  const refuse = () => {
    throw new RewardsUnavailableError(
      "Points are not available: the order-scoped Rewards points API is a proposal "
      + "(nojendraola/accqui-mobile PR #5) and no implementation is deployed. "
      + "A proposed contract is not an endpoint.");
  };
  return {
    kind: "production",
    async reserve() { refuse(); },
    async inspect() { refuse(); },
    async redeem() { refuse(); },
    async release() { refuse(); },
    async reverse() { refuse(); },
  };
}

/**
 * The development stand-in.
 *
 * It implements the SEMANTICS of the real Rewards ledger, not a simulation of
 * the real service's performance or failure modes, so that the order code
 * exercises the same state machine it will meet in production:
 *   * a hold is SUBTRACTED from what can be spent while it is outstanding, and
 *     becomes a real debit only on redemption. This mirrors
 *     `accqui.member_point_balances.available_points`, which since migration 006
 *     of accqui-mobile already counts confirmed movements plus outstanding
 *     pending debits. (An earlier comment here claimed the live ledger did not
 *     do this. That claim was measured against a database rebuilt from only part
 *     of the migration chain, and is withdrawn.);
 *   * redeem, release and reverse are idempotent;
 *   * release is refused while a payment attempt is open;
 *   * expiry never releases anything, because nothing here reads the clock.
 */
export function createDevelopmentRewardsAdapter(env = process.env) {
  if (env.NODE_ENV === "production") {
    throw new Error("The development Rewards adapter must never be constructed in production");
  }
  if (env.EVENTS_DEV_REWARDS_ADAPTER !== "true") {
    throw new Error('EVENTS_DEV_REWARDS_ADAPTER must be exactly "true" to use the development Rewards adapter');
  }

  const seed = Number.parseInt(env.EVENTS_DEV_REWARDS_SEED_POINTS ?? "2470", 10);
  if (!Number.isSafeInteger(seed) || seed < 0) {
    throw new Error("EVENTS_DEV_REWARDS_SEED_POINTS must be a non-negative whole number");
  }

  /** memberRef -> { confirmed, holds: Map<holdId, hold> } */
  const members = new Map();
  /** orderRef -> holdId, so `reserve` is idempotent on the business fact. */
  const byOrder = new Map();

  const member = (ref) => {
    if (!members.has(ref)) members.set(ref, { confirmed: seed, holds: new Map(), redemptions: new Map() });
    return members.get(ref);
  };

  /** Confirmed points minus every outstanding hold. The contract's encumbered
   *  balance: a hold that is not subtracted is not a hold. */
  const spendable = (m) => {
    let held = 0;
    for (const h of m.holds.values()) if (h.status === "HELD") held += h.points;
    return m.confirmed - held;
  };

  const view = (h) => ({
    holdId: h.holdId, orderRef: h.orderRef, points: h.points, status: h.status,
    heldAt: h.heldAt, expiresAt: h.expiresAt,
    paymentAttemptRef: h.paymentAttemptRef ?? null,
    releasedReason: h.releasedReason ?? null,
    redemptionId: h.redemptionId ?? null,
    reversedPoints: h.reversedPoints ?? 0,
    reversiblePoints: h.status === "REDEEMED" ? h.points - (h.reversedPoints ?? 0) : 0,
    source: "development-adapter",
  });

  return {
    kind: "development",

    async balance(memberRef) {
      const m = member(memberRef);
      return { confirmed: m.confirmed, spendable: spendable(m), source: "development-adapter" };
    },

    async reserve({ memberRef, orderRef, points, expiresAt }) {
      const m = member(memberRef);
      const existing = byOrder.get(orderRef);
      // Idempotent on the ORDER, not on a caller-supplied key. A retry that
      // generates a fresh key still cannot create a second hold.
      if (existing) return view(m.holds.get(existing));
      if (points > spendable(m)) {
        throw new RewardsRefusedError(
          "Not enough points are available once existing holds are counted", "insufficient_points");
      }
      const holdId = randomUUID();
      const hold = {
        holdId, orderRef, points, status: "HELD",
        heldAt: new Date().toISOString(), expiresAt,
        paymentAttemptRef: null, reversedPoints: 0,
      };
      m.holds.set(holdId, hold);
      byOrder.set(orderRef, holdId);
      return view(hold);
    },

    async inspect({ memberRef, holdId, orderRef }) {
      const m = member(memberRef);
      const id = holdId ?? byOrder.get(orderRef);
      const hold = id ? m.holds.get(id) : undefined;
      // An unknown hold is reported as unknown rather than invented. After a
      // restart this adapter has forgotten everything, and saying so is more
      // useful than pretending the points are still held.
      if (!hold) return { known: false, source: "development-adapter" };
      return { known: true, ...view(hold) };
    },

    async attachPaymentAttempt({ memberRef, holdId, paymentAttemptRef }) {
      const hold = member(memberRef).holds.get(holdId);
      if (!hold) throw new RewardsRefusedError("Unknown hold", "hold_unknown");
      hold.paymentAttemptRef = paymentAttemptRef;
      return view(hold);
    },

    async clearPaymentAttempt({ memberRef, holdId }) {
      const hold = member(memberRef).holds.get(holdId);
      if (!hold) throw new RewardsRefusedError("Unknown hold", "hold_unknown");
      hold.paymentAttemptRef = null;
      return view(hold);
    },

    async redeem({ memberRef, holdId }) {
      const m = member(memberRef);
      const hold = m.holds.get(holdId);
      if (!hold) throw new RewardsRefusedError("Unknown hold", "hold_unknown");
      if (hold.status === "RELEASED") {
        throw new RewardsRefusedError("The points were already returned; a new order is required", "hold_released");
      }
      // Idempotent success, not a conflict: a retry after a lost response is
      // the normal case, and making it an error trains callers to ignore errors.
      if (hold.status === "REDEEMED") return view(hold);
      hold.status = "REDEEMED";
      hold.redemptionId = randomUUID();
      m.confirmed -= hold.points;
      m.redemptions.set(hold.redemptionId, holdId);
      return view(hold);
    },

    async release({ memberRef, holdId, reason }) {
      const hold = member(memberRef).holds.get(holdId);
      if (!hold) throw new RewardsRefusedError("Unknown hold", "hold_unknown");
      if (hold.status === "REDEEMED") {
        throw new RewardsRefusedError("Already redeemed; reverse it instead of releasing it", "already_redeemed");
      }
      if (hold.status === "RELEASED") return view(hold);
      // The finality rule, in the adapter as well as in the database: an open
      // payment attempt blocks release at ANY age.
      if (hold.paymentAttemptRef) {
        throw new RewardsRefusedError(
          "A payment attempt is still open on this hold", "payment_in_flight");
      }
      hold.status = "RELEASED";
      hold.releasedReason = reason;
      return view(hold);
    },

    async reverse({ memberRef, redemptionId, points }) {
      const m = member(memberRef);
      const holdId = m.redemptions.get(redemptionId);
      const hold = holdId ? m.holds.get(holdId) : undefined;
      if (!hold) throw new RewardsRefusedError("Unknown redemption", "redemption_unknown");
      const remaining = hold.points - hold.reversedPoints;
      if (points > remaining) {
        throw new RewardsRefusedError(
          `Only ${remaining} points remain reversible on this redemption`, "reversal_exceeds_redemption");
      }
      hold.reversedPoints += points;
      m.confirmed += points;
      return view(hold);
    },
  };
}

/**
 * Two independent conditions, both required, exactly as the staff authorizer
 * does. Neither `NODE_ENV` alone nor a flag alone can turn the stand-in on.
 */
export function resolveRewardsAdapter(env = process.env) {
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_REWARDS_ADAPTER === "true") {
    return createDevelopmentRewardsAdapter(env);
  }
  return createProductionRewardsAdapter();
}
