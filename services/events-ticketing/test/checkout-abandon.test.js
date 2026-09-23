// Focused unit coverage for the abandoned-checkout coordinator.
//
// The real PostgreSQL/Stripe-simulator path lives in payments.test.js. These
// tests keep the orchestration contract runnable without a database: identity
// comes from the order, provider finality precedes release, uncertainty fails
// closed, and a pending Rewards release is reported honestly.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PaymentsRepository } from "../src/payments.js";
import { PaymentError } from "../src/stripe.js";

const ORDER = "00000000-0000-4000-8000-000000000001";

function subject({ outcomes = [{ paymentIntentId: "pi_test", outcome: "cancelled" }],
  released = { status: "RELEASED" }, finalityError = null } = {}) {
  const calls = [];
  const orders = {
    async release(...args) { calls.push(["release", ...args]); return released; },
  };
  const payments = new PaymentsRepository({
    async query(sql, values) {
      calls.push(["lookup", values]);
      return { rows: sql.includes("member_ref") ? [{ member_ref: "accqui:member" }] : [] };
    },
  }, { provider: {}, orders, rewards: {} });
  payments.cancelOpenAttempt = async (args) => {
    calls.push(["cancel", args]);
    return { orderId: ORDER, outcomes, cannotSucceed: false };
  };
  payments.assertCannotSucceed = async (orderId) => {
    calls.push(["confirm", orderId]);
    if (finalityError) throw finalityError;
    return { intentsChecked: outcomes.length };
  };
  return { payments, calls };
}

describe("abandoned checkout coordinator", () => {
  it("derives the member and confirms Stripe before releasing", async () => {
    const { payments, calls } = subject();
    const result = await payments.abandonCheckout({ orderId: ORDER, staffRef: "accqui:staff", requestId: "req-1" });

    assert.equal(result.status, "RELEASED");
    assert.equal(result.releasePending, false);
    assert.deepEqual(calls.map(([kind]) => kind), ["lookup", "cancel", "confirm", "release"]);
    assert.equal(calls[1][1].memberRef, "accqui:member", "member identity came from the order");
    assert.deepEqual(calls[3].slice(1, 4), [ORDER, "accqui:member", "PAYMENT_ABANDONED"]);
  });

  it("fails closed when Stripe cannot prove finality", async () => {
    const uncertain = new PaymentError("Stripe could not be read", "payment_outcome_uncertain", 409);
    const { payments, calls } = subject({ finalityError: uncertain });
    await assert.rejects(
      () => payments.abandonCheckout({ orderId: ORDER, staffRef: "accqui:staff", requestId: "req-2" }),
      (error) => error === uncertain,
    );
    assert.equal(calls.some(([kind]) => kind === "release"), false);
  });

  it("refuses an order that never had a Stripe checkout", async () => {
    const { payments, calls } = subject({ outcomes: [] });
    await assert.rejects(
      () => payments.abandonCheckout({ orderId: ORDER, staffRef: "accqui:staff", requestId: "req-3" }),
      (error) => error.code === "payment_attempt_not_found",
    );
    assert.equal(calls.some(([kind]) => kind === "confirm"), false);
    assert.equal(calls.some(([kind]) => kind === "release"), false);
  });

  it("reports a pending Rewards release without claiming inventory was returned", async () => {
    const { payments } = subject({ released: { status: "RESERVED" } });
    const result = await payments.abandonCheckout({ orderId: ORDER, staffRef: "accqui:staff", requestId: "req-4" });
    assert.equal(result.status, "RESERVED");
    assert.equal(result.releasePending, true);
    assert.match(result.message, /inventory remains held/i);
  });
});
