import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PaymentsRepository } from "../src/payments.js";

const ORDER = "908837b0-9a65-43b1-8e1a-cec4476ee72b";
const SESSION = "cs_live_confirmation_session_123456789";

function repository({ matches = true } = {}) {
  const seen = [];
  const pool = {
    async query(sql, values) {
      seen.push({ sql, values });
      return { rows: matches ? [{ member_ref: "guest:member" }] : [] };
    },
  };
  const orders = {
    async get(orderId, memberRef) {
      assert.equal(orderId, ORDER);
      assert.equal(memberRef, "guest:member");
      return { id: ORDER, eventId: "event-1", status: "PAID", quantity: 1 };
    },
    async eventSummary(eventId) {
      assert.equal(eventId, "event-1");
      return { id: eventId, title: "Garba" };
    },
  };
  return { payments: new PaymentsRepository(pool, { orders }), seen };
}

describe("hosted Checkout confirmation lookup", () => {
  it("requires the recorded order and Stripe Session pair", async () => {
    const { payments, seen } = repository();
    const result = await payments.confirmationForHostedCheckout({ orderId: ORDER, sessionId: SESSION });
    assert.equal(result.id, ORDER);
    assert.equal(result.event.title, "Garba");
    assert.deepEqual(Object.keys(result).sort(), [
      "currency", "event", "eventId", "fulfilmentStatus", "id", "payablePence", "quantity", "status",
    ]);
    assert.deepEqual(seen[0].values, [ORDER, SESSION]);
    assert.match(seen[0].sql, /s\.order_id = \$1 and s\.provider_session_id = \$2/);
  });

  it("returns the same not-found refusal for malformed and mismatched sessions", async () => {
    const malformed = repository();
    await assert.rejects(
      malformed.payments.confirmationForHostedCheckout({ orderId: ORDER, sessionId: "not-stripe" }),
      (error) => error.code === "confirmation_not_found" && error.httpStatus === 404,
    );
    assert.equal(malformed.seen.length, 0, "malformed bearer values must not reach PostgreSQL");

    const mismatched = repository({ matches: false });
    await assert.rejects(
      mismatched.payments.confirmationForHostedCheckout({ orderId: ORDER, sessionId: SESSION }),
      (error) => error.code === "confirmation_not_found" && error.httpStatus === 404,
    );
  });
});
