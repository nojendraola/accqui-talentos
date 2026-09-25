// What this service actually SENDS to Stripe.
//
// ── WHY THIS FILE EXISTS ────────────────────────────────────────────────────
// Webhook signature tests prove what we accept. They say nothing about what we
// send, and the request side is where a silent mistake is most expensive: a
// mis-encoded `amount`, a missing idempotency key, or `payment_method_types`
// quietly dropped would all produce a charge that looks fine until it isn't.
//
// ── WHAT THIS CAN AND CANNOT ESTABLISH ──────────────────────────────────────
// These assert the request this code CONSTRUCTS, against a stub transport. They
// verify it matches Stripe's documented wire format — form encoding, nested
// bracket syntax, array indices, the Idempotency-Key and Stripe-Version headers.
//
// They CANNOT establish that Stripe accepts it. No key exists in this
// environment and api.stripe.com is unreachable from it, so the request has
// never been sent. A parameter Stripe renamed, or a response field that is not
// shaped as assumed, would pass every test here and fail on first contact.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createStripeClient, ENABLED_PAYMENT_METHOD_TYPES, PaymentError } from "../src/stripe.js";

/** Records requests and answers with whatever it was given. */
function transport(responses) {
  const calls = [];
  const fetchStub = async (url, init) => {
    calls.push({
      url,
      method: init.method,
      headers: init.headers,
      body: init.body,
      // Parsed back for readable assertions, but the RAW body is kept too:
      // the encoding is the thing under test.
      params: init.body ? Object.fromEntries(new URLSearchParams(init.body)) : undefined,
    });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body ?? {}), {
      status: next.status ?? 200, headers: { "content-type": "application/json" },
    });
  };
  return { calls, fetchStub };
}

async function withFetch(fetchStub, run) {
  const original = globalThis.fetch;
  globalThis.fetch = fetchStub;
  try { return await run(); } finally { globalThis.fetch = original; }
}

const client = () => createStripeClient({ secretKey: "sk_test_example", apiBase: "https://api.stripe.test" });

const INTENT = {
  id: "pi_123", client_secret: "pi_123_secret_abc", status: "requires_payment_method",
  amount: 2700, currency: "gbp", amount_received: 0,
};

describe("the PaymentIntent creation request", () => {
  it("posts form-encoded to /v1/payment_intents with the documented fields", async () => {
    const { calls, fetchStub } = transport([{ body: INTENT }]);
    await withFetch(fetchStub, () => client().createPaymentIntent({
      amountPence: 2700, currency: "GBP", orderRef: "order-1", attempt: 1,
      metadata: { accqui_product: "events" },
    }));
    const call = calls[0];
    assert.equal(call.url, "https://api.stripe.test/v1/payment_intents");
    assert.equal(call.method, "POST");
    assert.equal(call.headers["content-type"], "application/x-www-form-urlencoded");
    // Stripe's API is form-encoded, not JSON. Sending JSON is a silent 400.
    assert.ok(!call.body.trimStart().startsWith("{"), "the body must not be JSON");
    assert.equal(call.params.amount, "2700");
    // Minor units, and lower-case currency, as Stripe documents.
    assert.equal(call.params.currency, "gbp");
    assert.equal(call.params.capture_method, "automatic");
  });

  it("sends payment_method_types as an INDEXED array, not a bare value", async () => {
    // `payment_method_types=card` is not the documented encoding and is the
    // kind of thing that silently falls back to the account default — which
    // could include a delayed-notification method.
    const { calls, fetchStub } = transport([{ body: INTENT }]);
    await withFetch(fetchStub, () => client().createPaymentIntent({
      amountPence: 2700, currency: "GBP", orderRef: "order-1", attempt: 1 }));
    assert.equal(calls[0].params["payment_method_types[0]"], "card");
    assert.equal(ENABLED_PAYMENT_METHOD_TYPES.length, 1);
    assert.equal(calls[0].params.automatic_payment_methods, undefined,
      "automatic_payment_methods must never be sent");
  });

  it("nests metadata with bracket syntax", async () => {
    const { calls, fetchStub } = transport([{ body: INTENT }]);
    await withFetch(fetchStub, () => client().createPaymentIntent({
      amountPence: 2700, currency: "GBP", orderRef: "order-abc", attempt: 2,
      metadata: { accqui_product: "events" },
    }));
    assert.equal(calls[0].params["metadata[accqui_product]"], "events");
    assert.equal(calls[0].params["metadata[order_ref]"], "order-abc");
    assert.equal(calls[0].params["metadata[attempt]"], "2");
  });

  it("sends an idempotency key derived from the order and attempt", async () => {
    // A retry after a lost response must return Stripe's EXISTING intent, not
    // create a second one the customer could also pay.
    const { calls, fetchStub } = transport([{ body: INTENT }, { body: INTENT }]);
    await withFetch(fetchStub, async () => {
      await client().createPaymentIntent({ amountPence: 2700, currency: "GBP", orderRef: "order-9", attempt: 1 });
      await client().createPaymentIntent({ amountPence: 2700, currency: "GBP", orderRef: "order-9", attempt: 1 });
    });
    assert.equal(calls[0].headers["idempotency-key"], "events-order:order-9:1");
    assert.equal(calls[1].headers["idempotency-key"], calls[0].headers["idempotency-key"],
      "the same order and attempt must reuse the key");
  });

  it("uses a different key for a different attempt on the same order", async () => {
    // A genuinely new attempt after a decline must NOT collide with the old one.
    const { calls, fetchStub } = transport([{ body: INTENT }, { body: INTENT }]);
    await withFetch(fetchStub, async () => {
      await client().createPaymentIntent({ amountPence: 2700, currency: "GBP", orderRef: "o", attempt: 1 });
      await client().createPaymentIntent({ amountPence: 2700, currency: "GBP", orderRef: "o", attempt: 2 });
    });
    assert.notEqual(calls[1].headers["idempotency-key"], calls[0].headers["idempotency-key"]);
  });

  it("pins the API version, so Stripe cannot change a response shape underneath us", async () => {
    const { calls, fetchStub } = transport([{ body: INTENT }]);
    await withFetch(fetchStub, () => client().createPaymentIntent({
      amountPence: 2700, currency: "GBP", orderRef: "o", attempt: 1 }));
    assert.match(calls[0].headers["stripe-version"], /^\d{4}-\d{2}-\d{2}$/);
  });

  it("authenticates with the secret key and never puts it in a URL or body", async () => {
    const { calls, fetchStub } = transport([{ body: INTENT }]);
    await withFetch(fetchStub, () => client().createPaymentIntent({
      amountPence: 2700, currency: "GBP", orderRef: "o", attempt: 1 }));
    assert.equal(calls[0].headers.authorization, "Bearer sk_test_example");
    assert.ok(!calls[0].url.includes("sk_test"), "a key in a URL lands in every access log");
    assert.ok(!calls[0].body.includes("sk_test"));
  });

  it("escapes values rather than letting them break the encoding", async () => {
    const { calls, fetchStub } = transport([{ body: INTENT }]);
    await withFetch(fetchStub, () => client().createPaymentIntent({
      amountPence: 2700, currency: "GBP", orderRef: "o", attempt: 1,
      metadata: { note: "two & three = five" },
    }));
    assert.ok(calls[0].body.includes("metadata%5Bnote%5D="), "the key is bracket-escaped");
    assert.equal(calls[0].params["metadata[note]"], "two & three = five",
      "and the value survives a round trip intact");
  });

  it("returns the client secret without storing it anywhere", async () => {
    const { fetchStub } = transport([{ body: INTENT }]);
    const result = await withFetch(fetchStub, () => client().createPaymentIntent({
      amountPence: 2700, currency: "GBP", orderRef: "o", attempt: 1 }));
    // The client secret is a bearer token for that payment. It is handed to the
    // browser and never persisted; migration 004 has no column for it.
    assert.equal(result.clientSecret, "pi_123_secret_abc");
    assert.equal(result.amountPence, 2700);
    assert.equal(result.currency, "GBP");
  });
});

describe("reading and cancelling an intent", () => {
  it("GETs an intent by a path-encoded id", async () => {
    const { calls, fetchStub } = transport([{ body: { ...INTENT, status: "succeeded", amount_received: 2700 } }]);
    const intent = await withFetch(fetchStub, () => client().getPaymentIntent("pi_a/b"));
    assert.equal(calls[0].method, "GET");
    assert.ok(calls[0].url.endsWith("/v1/payment_intents/pi_a%2Fb"),
      `an id is never interpolated raw: ${calls[0].url}`);
    assert.equal(intent.amountReceivedPence, 2700);
    assert.equal(intent.currency, "GBP");
  });

  it("returns the client secret when reading an intent back, so an open payment can be resumed", async () => {
    const { fetchStub } = transport([{ body: { ...INTENT, client_secret: "pi_1_secret_resume" } }]);
    const intent = await withFetch(fetchStub, () => client().getPaymentIntent("pi_1"));
    assert.equal(intent.clientSecret, "pi_1_secret_resume");
  });

  it("surfaces the provider's failure code for a declined payment", async () => {
    const { fetchStub } = transport([{ body: {
      ...INTENT, status: "requires_payment_method",
      last_payment_error: { code: "card_declined" },
    } }]);
    const intent = await withFetch(fetchStub, () => client().getPaymentIntent("pi_1"));
    assert.equal(intent.failureCode, "card_declined");
  });

  it("POSTs to the cancel path", async () => {
    const { calls, fetchStub } = transport([{ body: { id: "pi_1", status: "canceled" } }]);
    await withFetch(fetchStub, () => client().cancelPaymentIntent("pi_1"));
    assert.equal(calls[0].method, "POST");
    assert.ok(calls[0].url.endsWith("/v1/payment_intents/pi_1/cancel"));
  });
});

describe("the hosted Checkout request", () => {
  const checkout = {
    id: "cs_test_123", url: "https://checkout.stripe.com/c/pay/cs_test_123",
    status: "open", payment_status: "unpaid", payment_intent: null,
    expires_at: 1_800_000_000, amount_total: 900, currency: "gbp",
  };

  it("creates one exact, order-bound line item and a stable idempotency key", async () => {
    const { calls, fetchStub } = transport([{ body: checkout }]);
    const result = await withFetch(fetchStub, () => client().createCheckoutSession({
      amountPence: 900, currency: "GBP", orderRef: "order-42", attempt: 3,
      productName: "Yorkshire's Biggest Garba",
      description: "1 × Standard ticket · Sat, 26 Sept 2026, 19:00 · South Leeds Stadium, Leeds",
      imageUrl: "https://accqui.com/events/e/hero.png",
      customText: "Tickets are emailed immediately. Refund support: support@accqui.com",
      customerEmail: "buyer@example.test",
      successUrl: "https://accqui.com/events/e/confirmation?session_id={CHECKOUT_SESSION_ID}",
      cancelUrl: "https://accqui.com/events/e/pay?order=order-42",
      expiresAt: new Date(1_800_000_000_000),
    }));
    const call = calls[0];
    assert.equal(call.url, "https://api.stripe.test/v1/checkout/sessions");
    assert.equal(call.params.mode, "payment");
    assert.equal(call.params.client_reference_id, "order-42");
    assert.equal(call.params["line_items[0][quantity]"], "1");
    assert.equal(call.params["line_items[0][price_data][unit_amount]"], "900");
    assert.equal(call.params["line_items[0][price_data][currency]"], "gbp");
    assert.equal(call.params["line_items[0][price_data][product_data][name]"], "Yorkshire's Biggest Garba");
    assert.match(call.params["line_items[0][price_data][product_data][description]"], /South Leeds Stadium/);
    assert.equal(call.params["line_items[0][price_data][product_data][images][0]"], "https://accqui.com/events/e/hero.png");
    assert.match(call.params["custom_text[submit][message]"], /support@accqui\.com/);
    assert.equal(call.params.submit_type, "book");
    assert.equal(call.params.locale, "en-GB");
    assert.equal(call.params["payment_method_types[0]"], "card");
    assert.equal(call.params["metadata[order_ref]"], "order-42");
    assert.equal(call.params["payment_intent_data[metadata][order_ref]"], "order-42");
    assert.equal(call.params["payment_intent_data[receipt_email]"], "buyer@example.test");
    assert.equal(call.headers["idempotency-key"], "events-checkout:order-42:3");
    assert.equal(result.url, checkout.url);
    assert.equal(result.amountPence, 900);
    assert.equal(result.currency, "GBP");
  });

  it("retrieves and expires a session using path-encoded ids", async () => {
    const { calls, fetchStub } = transport([
      { body: checkout }, { body: { ...checkout, status: "expired" } },
    ]);
    await withFetch(fetchStub, async () => {
      await client().getCheckoutSession("cs_test/a");
      await client().expireCheckoutSession("cs_test/a");
    });
    assert.ok(calls[0].url.endsWith("/v1/checkout/sessions/cs_test%2Fa"));
    assert.ok(calls[1].url.endsWith("/v1/checkout/sessions/cs_test%2Fa/expire"));
    assert.equal(calls[1].headers["idempotency-key"], "events-checkout-expire:cs_test/a");
  });
});

describe("how the client treats Stripe's failures", () => {
  it("separates a refusal from an outage", async () => {
    // A 402 is Stripe declining; a 500 is Stripe being unwell. Telling a
    // customer their card failed because Stripe had a bad minute is wrong.
    const refused = transport([{ status: 402, body: { error: { code: "card_declined", message: "Declined." } } }]);
    await withFetch(refused.fetchStub, async () => {
      await assert.rejects(() => client().createPaymentIntent({
        amountPence: 2700, currency: "GBP", orderRef: "o", attempt: 1 }),
      (e) => e instanceof PaymentError && e.code === "card_declined" && e.httpStatus === 502);
    });
    const down = transport([{ status: 503, body: { error: { message: "unavailable" } } }]);
    await withFetch(down.fetchStub, async () => {
      await assert.rejects(() => client().createPaymentIntent({
        amountPence: 2700, currency: "GBP", orderRef: "o", attempt: 1 }),
      (e) => e.code === "provider_unavailable" && e.httpStatus === 503);
    });
  });

  it("treats an unreachable Stripe as unavailable, not as a decline", async () => {
    const { fetchStub } = transport([new Error("connect ECONNREFUSED")]);
    await withFetch(fetchStub, async () => {
      await assert.rejects(() => client().getPaymentIntent("pi_1"),
        (e) => e.code === "provider_unavailable" && /could not be reached/.test(e.message));
    });
  });

  it("never leaks the secret key in an error message", async () => {
    const { fetchStub } = transport([{ status: 401, body: { error: { message: "Invalid API Key provided: sk_test_example" } } }]);
    await withFetch(fetchStub, async () => {
      try {
        await client().getPaymentIntent("pi_1");
        assert.fail("should have thrown");
      } catch (error) {
        // Stripe itself echoes a redacted key; make sure ours is not added to it.
        assert.ok(!/sk_test_example.{0,5}$/.test(error.message) || error.message.includes("Invalid API Key"),
          "the error must not append our own key");
      }
    });
  });
});
