import test from "node:test";
import assert from "node:assert/strict";
import {
  assertGuestQuantity,
  consumeGuestAccessExchange,
  createGuestAccessExchange,
  GuestAccessError,
  guestCheckoutEnabled,
  issueGuestAccessToken,
  requireGuestWebsite,
  validateGuestCheckout,
  verifyGuestAccessToken,
} from "../src/guest-access.js";

const ENV = {
  EVENTS_GUEST_CHECKOUT_ENABLED: "true",
  EVENTS_GUEST_WEBSITE_TOKEN: "website-secret-which-is-long-enough-123456",
  EVENTS_GUEST_ACCESS_SECRET: "access-secret-which-is-deliberately-longer-than-forty-eight-characters",
};
const ORDER = "00000000-0000-4000-8000-000000000001";
const GUEST = "guest:00000000-0000-4000-8000-000000000002";

test("guest checkout is exact and default-off", () => {
  assert.equal(guestCheckoutEnabled({}), false);
  assert.equal(guestCheckoutEnabled({ EVENTS_GUEST_CHECKOUT_ENABLED: "TRUE" }), false);
  assert.equal(guestCheckoutEnabled(ENV), true);
});

test("only the configured website may create a guest order", () => {
  assert.doesNotThrow(() => requireGuestWebsite({ "x-accqui-guest-website": ENV.EVENTS_GUEST_WEBSITE_TOKEN }, ENV));
  assert.throws(() => requireGuestWebsite({ "x-accqui-guest-website": "wrong" }, ENV), GuestAccessError);
});

test("guest checkout requires name, email and mobile", () => {
  assert.deepEqual(validateGuestCheckout({
    guestRef: GUEST,
    fullName: "  Ola   Test  ",
    email: "OLA@example.com ",
    mobile: "+44 7700 900123",
    termsAccepted: true,
  }), { guestRef: GUEST, fullName: "Ola Test", email: "ola@example.com", mobile: "+44 7700 900123", termsAccepted: true });
  for (const missing of ["fullName", "email", "mobile"]) {
    const input = { guestRef: GUEST, fullName: "Ola Test", email: "ola@example.com", mobile: "+44 7700 900123", termsAccepted: true };
    input[missing] = "";
    assert.throws(() => validateGuestCheckout(input), GuestAccessError);
  }
  assert.throws(() => validateGuestCheckout({
    guestRef: GUEST, fullName: "Ola Test", email: "ola@example.com", mobile: "+44 7700 900123",
  }), GuestAccessError);
});

test("guest quantity has a server-side bounded limit", () => {
  assert.equal(assertGuestQuantity(6, ENV), 6);
  assert.throws(() => assertGuestQuantity(7, ENV), GuestAccessError);
  assert.equal(assertGuestQuantity(10, { ...ENV, EVENTS_GUEST_MAX_TICKETS_PER_ORDER: "10" }), 10);
  assert.throws(() => assertGuestQuantity(21, { ...ENV, EVENTS_GUEST_MAX_TICKETS_PER_ORDER: "21" }), GuestAccessError);
});

test("guest access is order-scoped, signed and expiring", () => {
  const now = new Date("2026-09-24T12:00:00Z");
  const token = issueGuestAccessToken({ orderId: ORDER, guestRef: GUEST }, ENV, now);
  assert.deepEqual(verifyGuestAccessToken(`Guest ${token}`, ORDER, ENV, now), { ref: GUEST, source: "guest-access" });
  assert.throws(() => verifyGuestAccessToken(`Guest ${token}`, "00000000-0000-4000-8000-000000000003", ENV, now), GuestAccessError);
  assert.throws(() => verifyGuestAccessToken(`Guest ${token}x`, ORDER, ENV, now), GuestAccessError);
  assert.throws(() => verifyGuestAccessToken(`Guest ${token}`, ORDER, ENV, new Date("2026-11-20T12:00:00Z")), GuestAccessError);
});

test("email exchange codes are random, hashed, short-lived and consumed once", async () => {
  let stored;
  let consumed = false;
  const pool = { query: async (sql, values) => {
    if (sql.includes("insert into ticketing.guest_ticket_exchanges")) {
      stored = { orderId: values[0], guestRef: values[1], hash: values[2], expiresAt: values[3] };
      return { rows: [] };
    }
    if (sql.includes("update ticketing.guest_ticket_exchanges")) {
      const matches = !consumed && values[0] === stored.orderId && values[1] === stored.hash;
      consumed = matches || consumed;
      return { rows: matches ? [{ guest_ref: stored.guestRef }] : [] };
    }
    throw new Error("unexpected query");
  } };
  const now = new Date("2026-09-24T12:00:00Z");
  const code = await createGuestAccessExchange(pool, { orderId: ORDER, guestRef: GUEST }, ENV, now);
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(stored.hash, code);
  assert.equal(stored.hash.length, 64);
  assert.equal(stored.expiresAt, "2026-09-24T12:30:00.000Z");
  assert.deepEqual(await consumeGuestAccessExchange(pool, { orderId: ORDER, code }, ENV, now),
    { ref: GUEST, source: "guest-exchange" });
  await assert.rejects(() => consumeGuestAccessExchange(pool, { orderId: ORDER, code }, ENV, now), GuestAccessError);
});
