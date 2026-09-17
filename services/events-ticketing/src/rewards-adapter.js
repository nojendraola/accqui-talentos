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
 * The REAL client: talks to the Rewards service over HTTP.
 *
 * This is the implementation that matters. The Rewards service owns the points
 * ledger, so every operation here is a request, never a local computation — the
 * adapter holds no balance, caches nothing, and re-reads after every mutation
 * rather than predicting the result.
 *
 * AUTHORIZATION IS THE CALLER'S, NOT OURS. A member credential is passed in and
 * forwarded; this module never mints one, and the member is resolved by Rewards
 * from that credential rather than from anything we send in a body. If no
 * credential is available the call fails rather than proceeding as somebody.
 *
 * `available` is the ENCUMBERED balance the Rewards ledger computes: confirmed
 * movements plus outstanding pending debits, across every feature. A voucher
 * hold lowers it and so does an Events hold, which is the whole reason this
 * adapter can replace the in-memory stand-in without the order code changing.
 */
export function createHttpRewardsAdapter(options = {}) {
  const baseUrl = typeof options.baseUrl === "string" ? options.baseUrl.trim() : "";
  if (!baseUrl) throw new Error("A Rewards API base URL is required");
  let origin;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    throw new Error("EVENTS_REWARDS_API_BASE_URL must be an absolute URL");
  }
  const memberToken = options.memberToken;
  const timeoutMs = Number(options.timeoutMs ?? 10_000);

  async function call(method, path, { body, memberRef, idempotencyKey } = {}) {
    // The member reference is a routing hint for the DEVELOPMENT identity only.
    // Rewards resolves the member from the credential; if the two disagreed,
    // the credential wins, which is why nothing here sends a member id.
    const token = typeof memberToken === "function" ? await memberToken(memberRef) : memberToken;
    if (!token) {
      throw new RewardsUnavailableError(
        "No member credential is available, so points cannot be reached. "
        + "This service never mints one on a member's behalf.");
    }
    let response;
    try {
      response = await fetch(`${origin}${path}`, {
        method,
        headers: {
          accept: "application/json",
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          // Per call when the caller has a stable key for this exact effect
          // (events-order:<order>:g<generation>:<op>), else the configured one.
          ...((idempotencyKey ?? options.idempotencyKey)
            ? { "idempotency-key": idempotencyKey ?? options.idempotencyKey } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      // Unreachable is NOT the same as refused. A refusal is the ledger
      // speaking; this is the network, and the order path must not treat the
      // two alike.
      throw new RewardsUnavailableError(`The Rewards service could not be reached: ${cause.message}`);
    }
    const payload = await response.json().catch(() => null);
    if (response.ok) return payload;
    if (response.status >= 500 || response.status === 503) {
      throw new RewardsUnavailableError(payload?.message ?? `Rewards returned ${response.status}`);
    }
    throw new RewardsRefusedError(
      payload?.message ?? `Rewards refused the request (${response.status})`,
      payload?.code ?? "rewards_refused");
  }

  const holdPath = (holdId) => `/v1/events/points/holds/${encodeURIComponent(holdId)}`;

  /** Map the Rewards hold shape onto the seam the order code already speaks, so
   *  swapping this in for the development adapter changes no caller. */
  const view = (hold) => ({
    holdId: hold.holdId,
    orderRef: hold.orderRef,
    points: hold.points,
    status: (hold.status ?? "").toUpperCase(),
    heldAt: hold.heldAt,
    expiresAt: hold.expiresAt,
    paymentAttemptRef: hold.paymentAttemptRef ?? null,
    releasedReason: hold.releasedReason ? hold.releasedReason.toUpperCase() : null,
    redemptionId: hold.redemptionId ?? null,
    reversedPoints: hold.reversedPoints ?? 0,
    reversiblePoints: hold.reversiblePoints ?? 0,
    source: "rewards-service",
  });

  return {
    kind: "rewards-service",

    async balance(memberRef) {
      const body = await call("GET", "/v1/me/points", { memberRef });
      return {
        confirmed: body.confirmed,
        // The encumbered figure. Not recomputed here — recomputing it is how a
        // second authority starts.
        spendable: body.available,
        pending: body.pending,
        source: "rewards-service",
      };
    },

    async reserve({ memberRef, orderRef, points }) {
      return view(await call("POST", "/v1/events/points/holds", {
        memberRef, body: { orderRef, points },
      }));
    },

    async inspect({ memberRef, orderRef }) {
      try {
        return { known: true, ...view(await call(
          "GET", `/v1/events/points/holds?orderRef=${encodeURIComponent(orderRef)}`, { memberRef })) };
      } catch (error) {
        // ONLY "no hold for this order" means unknown. An earlier version
        // swallowed every refusal here, so a suspended member or a revoked
        // capability read as "nothing is held" — which is the most dangerous
        // possible answer to the question this method exists to settle.
        if (error instanceof RewardsRefusedError && error.code === "hold_not_found") {
          return { known: false, source: "rewards-service" };
        }
        throw error;
      }
    },

    async attachPaymentAttempt({ memberRef, holdId, paymentAttemptRef, idempotencyKey }) {
      return view(await call("POST", `${holdPath(holdId)}/payment-attempt`, {
        memberRef, body: { paymentAttemptRef }, idempotencyKey,
      }));
    },

    async clearPaymentAttempt({ memberRef, holdId, idempotencyKey }) {
      return view(await call("DELETE", `${holdPath(holdId)}/payment-attempt`, { memberRef, idempotencyKey }));
    },

    async redeem({ memberRef, holdId, settlementRef }) {
      return view(await call("POST", `${holdPath(holdId)}/redeem`, {
        memberRef, body: settlementRef ? { settlementRef } : {},
      }));
    },

    async release({ memberRef, holdId, reason, idempotencyKey }) {
      // The seam speaks upper case; Rewards speaks lower case. Converting here
      // rather than changing either is what keeps the order code unaware of
      // which adapter it holds.
      return view(await call("POST", `${holdPath(holdId)}/release`, {
        memberRef, body: { reason: String(reason ?? "").toLowerCase() }, idempotencyKey,
      }));
    },

    async reverse({ memberRef, holdId, refundRef, points }) {
      return view(await call("POST", `${holdPath(holdId)}/reverse`, {
        memberRef, body: { refundRef, points },
      }));
    },
  };
}

/**
 * Three implementations, one seam, and the choice is never implicit.
 *
 *   1. a configured Rewards service     -> the real client;
 *   2. development, flag set, no URL    -> the in-memory stand-in;
 *   3. anything else                    -> refuse and name the dependency.
 *
 * The real client wins wherever it is configured, including in production,
 * because a configured URL is an operator's explicit statement. The stand-in
 * still cannot be constructed in production at all.
 */
export function resolveRewardsAdapter(env = process.env) {
  const rewardsUrl = env.EVENTS_REWARDS_API_BASE_URL?.trim();
  if (rewardsUrl) {
    return createHttpRewardsAdapter({
      baseUrl: rewardsUrl,
      // A development-only credential, and it looks like one: a real deployment
      // forwards the member's own token from the request it is serving.
      memberToken: env.EVENTS_REWARDS_MEMBER_TOKEN,
    });
  }
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_REWARDS_ADAPTER === "true") {
    return createDevelopmentRewardsAdapter(env);
  }
  return createProductionRewardsAdapter();
}
