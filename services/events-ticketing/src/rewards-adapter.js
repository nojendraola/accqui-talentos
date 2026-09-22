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

/**
 * The ONLY release reasons Rewards accepts (accqui-mobile
 * `event-points-repository.ts` RELEASE_REASONS). Anything else is answered
 * `400 release_reason_required`, on every retry, so the hold stays held.
 */
export const REWARDS_RELEASE_REASONS = Object.freeze([
  "PAYMENT_FAILED", "PAYMENT_ABANDONED", "CUSTOMER_CANCELLED", "ORDER_EXPIRED_UNPAID", "EVENT_CANCELLED",
]);

/** Events reasons Rewards has no word for, and the Rewards reason each is sent as.
 *  Neither order ever reached a successful payment, which is what
 *  `payment_abandoned` records. The Events order keeps its own exact reason. */
const EVENTS_ONLY_RELEASE_REASONS = Object.freeze({
  ORDER_ABANDONED: "PAYMENT_ABANDONED",
  POINTS_HOLD_FAILED: "PAYMENT_ABANDONED",
});

/** The reason to send to Rewards for an Events release reason. Throws for a
 *  reason with no mapping: a new Events reason must be mapped deliberately,
 *  never sent and refused forever. */
export function rewardsReleaseReason(reason) {
  const upper = String(reason ?? "").toUpperCase();
  if (REWARDS_RELEASE_REASONS.includes(upper)) return upper;
  const mapped = EVENTS_ONLY_RELEASE_REASONS[upper];
  if (mapped) return mapped;
  throw new Error(`Release reason ${upper || "(none)"} has no Rewards equivalent`);
}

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
    sourceGeneration: h.sourceGeneration ?? 0,
    settlementRef: h.settlementRef ?? null,
    source: "development-adapter",
  });

  /** The hold a service request names, proving it belongs to the order it
   *  names. Rewards binds a hold to one order for ever; a stand-in that did not
   *  would let the order code pass tests the real service fails. */
  const bound = (memberRef, { holdId, orderRef }) => {
    const hold = member(memberRef).holds.get(holdId);
    if (!hold) throw new RewardsRefusedError("Unknown hold", "hold_not_found");
    if (orderRef !== undefined && hold.orderRef !== orderRef) {
      throw new RewardsRefusedError("That hold belongs to another order", "hold_order_mismatch");
    }
    return hold;
  };

  /**
   * The generation fence, with the same rules as the Rewards service (its
   * migration 016): an older decision changes nothing, the same decision
   * replays only when the hold already says what is asked, and anything else
   * claiming that generation is a conflict.
   */
  const fence = (hold, sourceGeneration, alreadySatisfied) => {
    if (!Number.isSafeInteger(sourceGeneration) || sourceGeneration < 1) {
      throw new RewardsRefusedError("sourceGeneration must be a whole number above zero", "invalid_request");
    }
    const applied = hold.sourceGeneration ?? 0;
    if (sourceGeneration < applied) {
      throw new RewardsRefusedError(
        `Generation ${applied} has already been applied`, "stale_generation");
    }
    if (sourceGeneration === applied) {
      if (alreadySatisfied) return "replay";
      throw new RewardsRefusedError(
        `Generation ${sourceGeneration} was already applied with a different outcome`, "generation_conflict");
    }
    return "apply";
  };

  const refuseTerminal = (hold) => {
    if (hold.status === "REDEEMED") {
      throw new RewardsRefusedError("Already redeemed; reverse it instead", "already_redeemed");
    }
    if (hold.status === "RELEASED") {
      throw new RewardsRefusedError("The points were already returned; a new order is required", "hold_released");
    }
  };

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
        paymentAttemptRef: null, reversedPoints: 0, sourceGeneration: 0, settlementRef: null,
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

    async attachPaymentAttempt({ memberRef, holdId, orderRef, paymentAttemptRef, sourceGeneration }) {
      const hold = bound(memberRef, { holdId, orderRef });
      refuseTerminal(hold);
      if (fence(hold, sourceGeneration, hold.paymentAttemptRef === paymentAttemptRef) === "replay") {
        return view(hold);
      }
      hold.paymentAttemptRef = paymentAttemptRef;
      hold.sourceGeneration = sourceGeneration;
      return view(hold);
    },

    /** Names the attempt it closes: a clear for an attempt that has since been
     *  replaced must not close the live one. With no attempt named it is the
     *  confirmation that none is open, which still advances the fence. */
    async clearPaymentAttempt({ memberRef, holdId, orderRef, paymentAttemptRef, sourceGeneration }) {
      const hold = bound(memberRef, { holdId, orderRef });
      refuseTerminal(hold);
      if (fence(hold, sourceGeneration, hold.paymentAttemptRef === null) === "replay") return view(hold);
      if (hold.paymentAttemptRef !== null && hold.paymentAttemptRef !== paymentAttemptRef) {
        throw new RewardsRefusedError(
          paymentAttemptRef === undefined
            ? "A clear must name the attempt it closes"
            : "That payment attempt is not the one currently open", "payment_attempt_mismatch");
      }
      hold.paymentAttemptRef = null;
      hold.sourceGeneration = sourceGeneration;
      return view(hold);
    },

    async redeem({ memberRef, holdId, orderRef, settlementRef }) {
      const m = member(memberRef);
      const hold = bound(memberRef, { holdId, orderRef });
      if (hold.status === "RELEASED") {
        throw new RewardsRefusedError("The points were already returned; a new order is required", "hold_released");
      }
      // Idempotent success, not a conflict: a retry after a lost response is
      // the normal case, and making it an error trains callers to ignore errors.
      // A DIFFERENT settlement for the same hold is not a retry.
      if (hold.status === "REDEEMED") {
        if (hold.settlementRef && settlementRef && hold.settlementRef !== settlementRef) {
          throw new RewardsRefusedError(
            "These points were already settled against a different payment", "settlement_ref_conflict");
        }
        return view(hold);
      }
      hold.settlementRef = settlementRef ?? null;
      hold.status = "REDEEMED";
      hold.redemptionId = randomUUID();
      m.confirmed -= hold.points;
      m.redemptions.set(hold.redemptionId, holdId);
      return view(hold);
    },

    async release({ memberRef, holdId, orderRef, reason: eventsReason, sourceGeneration }) {
      // Translated exactly as the HTTP adapter does, so an unmappable reason
      // fails here in development instead of only against real Rewards.
      const reason = rewardsReleaseReason(eventsReason);
      const hold = bound(memberRef, { holdId, orderRef });
      if (hold.status === "REDEEMED") {
        throw new RewardsRefusedError("Already redeemed; reverse it instead of releasing it", "already_redeemed");
      }
      if (hold.status !== "RELEASED") fence(hold, sourceGeneration, false);
      if (hold.status === "RELEASED") {
        if (hold.releasedReason && reason && hold.releasedReason !== reason) {
          throw new RewardsRefusedError(
            `These points were already returned for ${hold.releasedReason}`, "release_reason_conflict");
        }
        return view(hold);
      }
      // The finality rule, in the adapter as well as in the database: an open
      // payment attempt blocks release at ANY age.
      if (hold.paymentAttemptRef) {
        throw new RewardsRefusedError(
          "A payment attempt is still open on this hold", "payment_in_flight");
      }
      hold.status = "RELEASED";
      hold.releasedReason = reason;
      hold.sourceGeneration = sourceGeneration;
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
 * ── TWO CREDENTIALS, AND THEY ARE NOT INTERCHANGEABLE ──────────────────────
 * Since Rewards migration 016 the hold operations are SERVICE operations:
 *
 *   * `Authorization` carries THIS SERVICE's identity — on Cloud Run, a Google
 *     OIDC token for the Rewards API audience, fetched from the metadata server
 *     and never stored. No service-account key exists or is needed.
 *   * `X-Accqui-Member-Authorization` carries the CUSTOMER's own session, and
 *     only on `reserve`: spending someone's points needs that person. Every
 *     later step — the payment attempt, settlement, release, recovery — runs on
 *     the service identity alone, because a payment does not stop mattering
 *     when an access token expires an hour after checkout.
 *
 * Before 016 this module forwarded one member credential for everything, which
 * meant a customer could move their own hold directly and a worker could not
 * act at all once their session had gone.
 *
 * ── ORDERING ───────────────────────────────────────────────────────────────
 * Every mutation names the ORDER as well as the hold, and carries
 * `sourceGeneration` — this order's `points_sync_generation`. Rewards refuses
 * anything older than what it has applied (`stale_generation`), which is what
 * makes a delayed request harmless even when the worker that sent it has lost
 * its lease. Idempotency keys are derived from the order, the generation and
 * the operation, so a retry is the same request rather than a new one.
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
  const serviceToken = options.serviceToken;
  const memberToken = options.memberToken;
  const timeoutMs = Number(options.timeoutMs ?? 10_000);

  const resolve = async (source, memberRef) => (
    typeof source === "function" ? await source(memberRef) : source);

  async function call(method, path, {
    body, memberRef, idempotencyKey, memberCredential = false, memberCredentialToken,
  } = {}) {
    const token = await resolve(serviceToken, memberRef);
    if (!token) {
      throw new RewardsUnavailableError(
        "No service credential is available, so points cannot be reached. "
        + "This service never mints a member credential on a member's behalf.");
    }
    const headers = {
      accept: "application/json",
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
    };
    if (memberCredential) {
      // Only identification and `reserve` ask for this, and it is required in
      // both: without the customer's live session nobody may spend their points,
      // and proceeding on the service identity alone would be exactly that.
      //
      // The token given for THIS call wins over the configured one. A deployment
      // forwards the session from the request it is serving; the configured
      // token is a development convenience.
      const credential = memberCredentialToken ?? await resolve(memberToken, memberRef);
      if (!credential) {
        throw new RewardsRefusedError(
          "A signed-in customer session is required to spend points", "customer_session_required");
      }
      headers["x-accqui-member-authorization"] = `Bearer ${credential}`;
    }
    let response;
    try {
      response = await fetch(`${origin}${path}`, {
        method,
        headers,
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
    const refusal = new RewardsRefusedError(
      payload?.message ?? `Rewards refused the request (${response.status})`,
      payload?.code ?? "rewards_refused");
    // A refusal about ordering carries the hold as Rewards has it, so a caller
    // that was overtaken can converge without a second round trip.
    if (payload?.hold) refusal.hold = view(payload.hold);
    throw refusal;
  }

  const servicePath = (holdId) => `/v1/service/events/points/holds/${encodeURIComponent(holdId)}`;
  const key = (orderRef, generation, op) => `events-order:${orderRef}:g${generation}:${op}`;

  /** Map the Rewards hold shape onto the seam the order code already speaks, so
   *  swapping this in for the development adapter changes no caller. */
  function view(hold) {
    return {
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
      sourceGeneration: hold.sourceGeneration ?? 0,
      settlementRef: hold.settlementRef ?? null,
      source: "rewards-service",
    };
  }

  return {
    kind: "rewards-service",

    async balance(memberRef, { memberToken: token } = {}) {
      // A member-facing read, on the member's own credential. The session for
      // THIS request wins over any configured token, exactly as it does for
      // identification and for reserving points.
      const credential = token ?? await resolve(memberToken, memberRef);
      if (!credential) {
        throw new RewardsRefusedError(
          "A signed-in customer session is required to read a points balance", "customer_session_required");
      }
      let response;
      try {
        // `/v1/points/balance` is the REWARDS path. `/v1/me/points` is THIS
        // service's own pass-through, named differently on purpose so a
        // look-alike never starts a second authority — and calling the Rewards
        // origin with our own path name is how that distinction got inverted.
        // Measured against staging: `/v1/me/points` there is 404, and
        // `/v1/points/balance` returns exactly the {confirmed, available,
        // pending} this reads below.
        response = await fetch(`${origin}/v1/points/balance`, {
          headers: { accept: "application/json", authorization: `Bearer ${credential}` },
          cache: "no-store",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (cause) {
        throw new RewardsUnavailableError(`The Rewards service could not be reached: ${cause.message}`);
      }
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status >= 500) throw new RewardsUnavailableError(body?.message ?? "Rewards is unavailable");
        throw new RewardsRefusedError(body?.message ?? "Rewards refused the request", body?.code ?? "rewards_refused");
      }
      return {
        confirmed: body.confirmed,
        // The encumbered figure. Not recomputed here — recomputing it is how a
        // second authority starts.
        spendable: body.available,
        pending: body.pending,
        source: "rewards-service",
      };
    },

    /**
     * Who is this customer? The ONE question this service asks about identity.
     *
     * It never verifies a token itself: Rewards already does, and Rewards owns
     * the member registry the points hang off. The answer is a member
     * reference, never a provider subject, so a change of identity provider
     * does not detach a person from their orders and tickets.
     */
    async resolveMember({ memberToken: token }) {
      if (!token) {
        throw new RewardsRefusedError(
          "A signed-in customer session is required", "customer_session_required");
      }
      const body = await call("POST", "/v1/service/events/members/resolve", {
        memberCredential: true, memberCredentialToken: token,
      });
      return { memberRef: body?.memberRef ?? null };
    },

    async reserve({ memberRef, orderRef, points, memberToken: token }) {
      return view(await call("POST", "/v1/service/events/points/holds", {
        memberRef, body: { orderRef, points }, memberCredential: true, memberCredentialToken: token,
        // Idempotent on the ORDER in Rewards as well; the key is stable so a
        // retry after a lost response is the same request, not a new one.
        idempotencyKey: `events-order:${orderRef}:reserve`,
      }));
    },

    async inspect({ memberRef, orderRef }) {
      try {
        return { known: true, ...view(await call(
          "GET", `/v1/service/events/points/holds?orderRef=${encodeURIComponent(orderRef)}`, { memberRef })) };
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

    async attachPaymentAttempt({ memberRef, holdId, orderRef, paymentAttemptRef, sourceGeneration }) {
      return view(await call("POST", `${servicePath(holdId)}/payment-attempt`, {
        memberRef, body: { orderRef, paymentAttemptRef, sourceGeneration },
        idempotencyKey: key(orderRef, sourceGeneration, "attach"),
      }));
    },

    async clearPaymentAttempt({ memberRef, holdId, orderRef, paymentAttemptRef, sourceGeneration }) {
      return view(await call("POST", `${servicePath(holdId)}/payment-attempt/clear`, {
        memberRef,
        body: { orderRef, sourceGeneration, ...(paymentAttemptRef ? { paymentAttemptRef } : {}) },
        idempotencyKey: key(orderRef, sourceGeneration, "clear"),
      }));
    },

    async redeem({ memberRef, holdId, orderRef, settlementRef }) {
      return view(await call("POST", `${servicePath(holdId)}/redeem`, {
        memberRef, body: { orderRef, settlementRef },
        // Stable across retries of ONE settlement. A different settlement for
        // the same order is a different request and Rewards refuses it.
        idempotencyKey: `events-order:${orderRef}:redeem`,
      }));
    },

    async release({ memberRef, holdId, orderRef, reason, sourceGeneration }) {
      // The seam speaks upper case and Events' own reasons; Rewards speaks lower
      // case and only its five. Converting here rather than changing either is
      // what keeps the order code unaware of which adapter it holds.
      return view(await call("POST", `${servicePath(holdId)}/release`, {
        memberRef, body: { orderRef, reason: rewardsReleaseReason(reason).toLowerCase(), sourceGeneration },
        idempotencyKey: key(orderRef, sourceGeneration, "release"),
      }));
    },
  };
}

/**
 * A Google OIDC token for the Rewards API, from the Cloud Run metadata server.
 *
 * Fetched per call and cached only until shortly before it expires. Nothing is
 * written to disk and no service-account key is involved — the organisation
 * forbids creating one, and this is the reason it does not need to.
 */
export function createMetadataServiceToken(audience, env = process.env) {
  const host = env.GCE_METADATA_HOST?.trim() || "metadata.google.internal";
  const url = `http://${host}/computeMetadata/v1/instance/service-accounts/default/identity`
    + `?audience=${encodeURIComponent(audience)}`;
  let cached = null;
  return async () => {
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    let response;
    try {
      response = await fetch(url, {
        headers: { "metadata-flavor": "Google" },
        signal: AbortSignal.timeout(5_000),
      });
    } catch (cause) {
      throw new RewardsUnavailableError(
        `This service could not obtain its own identity token: ${cause.message}`);
    }
    if (!response.ok) {
      throw new RewardsUnavailableError(
        `This service could not obtain its own identity token (${response.status})`);
    }
    const token = (await response.text()).trim();
    if (!token) throw new RewardsUnavailableError("The identity token endpoint returned nothing");
    // A Google identity token lasts an hour; re-read a little before that
    // rather than parsing it, so nothing here depends on its shape.
    cached = { token, expiresAt: Date.now() + 45 * 60 * 1000 };
    return token;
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
  if (rewardsUrl && env.NODE_ENV === "production") {
    // Static tokens are development seams. In production the service speaks as
    // itself (a metadata-server OIDC token) and for the customer only with the
    // customer's own session from the request, so a copied token in the
    // environment can neither stand in for this service nor for a buyer.
    if (!env.EVENTS_REWARDS_SERVICE_AUDIENCE?.trim()) {
      throw new Error("EVENTS_REWARDS_SERVICE_AUDIENCE is required in production (the Rewards API origin).");
    }
    if (env.EVENTS_REWARDS_SERVICE_TOKEN?.trim() || env.EVENTS_REWARDS_MEMBER_TOKEN?.trim()) {
      throw new Error("EVENTS_REWARDS_SERVICE_TOKEN and EVENTS_REWARDS_MEMBER_TOKEN must not be set in production.");
    }
  }
  if (rewardsUrl) {
    return createHttpRewardsAdapter({
      baseUrl: rewardsUrl,
      // THIS SERVICE's identity. On Cloud Run it is a Google OIDC token for the
      // Rewards audience, fetched per call from the metadata server and never
      // stored; no service-account key exists. A static token is development
      // only, and it looks like one.
      serviceToken: env.EVENTS_REWARDS_SERVICE_AUDIENCE?.trim()
        ? createMetadataServiceToken(env.EVENTS_REWARDS_SERVICE_AUDIENCE.trim(), env)
        : env.EVENTS_REWARDS_SERVICE_TOKEN,
      // The CUSTOMER's session, used only to reserve points. A real deployment
      // passes the token from the request it is serving; a worker has none, and
      // needs none, because nothing after the reservation asks for one.
      memberToken: env.EVENTS_REWARDS_MEMBER_TOKEN,
    });
  }
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_REWARDS_ADAPTER === "true") {
    return createDevelopmentRewardsAdapter(env);
  }
  return createProductionRewardsAdapter();
}
