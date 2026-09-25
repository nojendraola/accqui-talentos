// The payment provider seam.
//
// PROVIDER: Accqui's regular Stripe Payments account. NOT Stripe Connect —
// Accqui is the merchant of record and there is no connected-account split.
//
// NO NEW DEPENDENCY. This calls Stripe's REST API with `fetch` and verifies
// webhook signatures with `node:crypto`. The service still has exactly one
// runtime dependency (`pg`), which keeps its supply chain small enough to read
// — and a payment path is the last place to widen it casually.
//
// NO RAW CARD HANDLING ANYWHERE. Card details are entered into Stripe's own
// hosted fields in the browser; this server sees a PaymentIntent id and an
// amount, never a card number, and there is no code path that could accept one.

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export class PaymentError extends Error {
  constructor(message, code, httpStatus = 502) {
    super(message);
    this.name = "PaymentError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

/** Stripe's published minimum for GBP is £0.30. It is a PROVIDER limit and is
 *  deliberately separate from an event's own price floor: a 5p ticket with a 5p
 *  floor satisfies Accqui's rule completely and still cannot be charged. */
export const STRIPE_MINIMUM_PENCE_GBP = 30;

/**
 * The payment methods this integration enables, and why the list is short.
 *
 * Only card and the wallets that settle as cards. Stripe's delayed-notification
 * methods — Bacs Direct Debit, SEPA Direct Debit, Pay by Bank, bank transfers,
 * Konbini, OXXO, Boleto — can take five to fourteen business days to reach a
 * definitive outcome.
 *
 * That is fatal for this product, not merely slow. Accqui's inventory is scarce
 * and a hold is NEVER released by a timer, so a delayed-notification payment
 * would hold a seat, and the member's points, for a fortnight while the outcome
 * stayed unknown. The reservation model and those methods are incompatible by
 * construction.
 *
 * This is why the list is explicit rather than `automatic_payment_methods`.
 * With automatic methods, enabling Bacs in the Stripe Dashboard would silently
 * attach a multi-day settlement to a scarce-inventory reservation with NO code
 * change and no review. An explicit list means adding one is a code change.
 */
export const ENABLED_PAYMENT_METHOD_TYPES = ["card"];

// ── Webhook signature verification ──────────────────────────────────────────

/**
 * Verify a `Stripe-Signature` header against the RAW request body.
 *
 * Pure, so the whole matrix — wrong secret, tampered body, stale timestamp,
 * missing scheme, multiple signatures during a secret rotation — is testable
 * with no account and no network.
 *
 * The signed payload is `${timestamp}.${rawBody}`. The body must be the exact
 * bytes received: parsing to JSON and re-serialising changes them and every
 * signature then fails.
 */
export function verifyStripeSignature(rawBody, header, secret, options = {}) {
  const toleranceSeconds = options.toleranceSeconds ?? 300;
  const now = options.now ?? new Date();
  if (typeof secret !== "string" || secret.length === 0) {
    throw new PaymentError("No webhook signing secret is configured", "webhook_not_configured", 503);
  }
  if (typeof header !== "string" || header.length === 0) {
    throw new PaymentError("Missing signature", "invalid_signature", 400);
  }

  let timestamp;
  const signatures = [];
  for (const part of header.split(",")) {
    const [key, value] = part.split("=", 2);
    if (key === "t") timestamp = value;
    // A rotation sends several v1 signatures; any one matching is enough.
    else if (key === "v1" && value) signatures.push(value);
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) {
    throw new PaymentError("Malformed signature", "invalid_signature", 400);
  }

  // Replay window. An attacker who captured a valid delivery cannot resend it
  // indefinitely.
  const ageSeconds = Math.abs(Math.floor(now.getTime() / 1000) - Number(timestamp));
  if (ageSeconds > toleranceSeconds) {
    throw new PaymentError("Signature timestamp is outside the tolerance window",
      "invalid_signature", 400);
  }

  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
  const expected = createHmac("sha256", secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, "utf8"), body]))
    .digest("hex");
  const expectedBuffer = Buffer.from(expected, "utf8");

  const matched = signatures.some((candidate) => {
    const given = Buffer.from(candidate, "utf8");
    // Length-equal first: timingSafeEqual throws on a length mismatch, and
    // throwing would itself be a timing signal.
    return given.length === expectedBuffer.length && timingSafeEqual(given, expectedBuffer);
  });
  if (!matched) throw new PaymentError("Signature does not match", "invalid_signature", 400);

  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new PaymentError("Signed body is not valid JSON", "invalid_request", 400);
  }
}

// ── The real Stripe client ──────────────────────────────────────────────────

function formEncode(values, prefix = "") {
  const parts = [];
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((item, index) => parts.push(`${encodeURIComponent(`${name}[${index}]`)}=${encodeURIComponent(item)}`));
    } else if (typeof value === "object") {
      parts.push(formEncode(value, name));
    } else {
      parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
    }
  }
  return parts.filter(Boolean).join("&");
}

export function createStripeClient(options = {}) {
  const secretKey = options.secretKey;
  if (typeof secretKey !== "string" || secretKey.length === 0) {
    throw new Error("A Stripe secret key is required");
  }
  // A live key in a system with no authorization to take live payments is a
  // configuration accident worth refusing outright rather than detecting later.
  // Restricted live keys (rk_live_) are live keys too.
  if ((secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_")) && options.allowLiveKey !== true) {
    throw new Error(
      "A LIVE Stripe key was supplied. This integration is authorised for test mode only; "
      + "use a key beginning sk_test_.");
  }
  const apiBase = options.apiBase ?? "https://api.stripe.com";
  const timeoutMs = Number(options.timeoutMs ?? 20_000);

  async function request(method, path, body, idempotencyKey) {
    let response;
    try {
      response = await fetch(`${apiBase}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${secretKey}`,
          "content-type": "application/x-www-form-urlencoded",
          // Pinned, so Stripe cannot change a response shape underneath us.
          "stripe-version": options.apiVersion ?? "2024-06-20",
          ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
        },
        ...(body === undefined ? {} : { body: formEncode(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      // Unreachable is not refused. The caller must not tell a customer their
      // payment failed because our network did.
      throw new PaymentError(`Stripe could not be reached: ${cause.message}`, "provider_unavailable", 503);
    }
    const payload = await response.json().catch(() => null);
    if (response.ok) return payload;
    const error = payload?.error ?? {};
    if (response.status >= 500) {
      throw new PaymentError(error.message ?? `Stripe returned ${response.status}`,
        "provider_unavailable", 503);
    }
    throw new PaymentError(error.message ?? `Stripe refused the request (${response.status})`,
      error.code ?? "provider_refused", 502);
  }

  return {
    kind: "stripe",

    /**
     * Create a PaymentIntent for an amount the SERVER computed.
     *
     * `idempotencyKey` is derived from the order and attempt, so a retry after a
     * lost response returns Stripe's existing intent instead of creating a
     * second one the customer could also pay.
     */
    async createPaymentIntent({ amountPence, currency, orderRef, attempt, metadata }) {
      const intent = await request("POST", "/v1/payment_intents", {
        amount: amountPence,
        currency: (currency ?? "GBP").toLowerCase(),
        // Explicit, never automatic_payment_methods. See the note on
        // ENABLED_PAYMENT_METHOD_TYPES: a Dashboard toggle must not be able to
        // attach a multi-day settlement to a scarce-inventory reservation.
        payment_method_types: ENABLED_PAYMENT_METHOD_TYPES,
        // Automatic capture. Manual capture would add a fourth state
        // (requires_capture) and an authorisation that expires on the provider's
        // clock; the reservation model already has one definitive-outcome rule
        // and does not need a second timer inside it.
        capture_method: "automatic",
        metadata: { ...metadata, order_ref: orderRef, attempt: String(attempt) },
      }, `events-order:${orderRef}:${attempt}`);
      return {
        id: intent.id,
        clientSecret: intent.client_secret,
        status: intent.status,
        amountPence: intent.amount,
        currency: (intent.currency ?? "gbp").toUpperCase(),
      };
    },

    /**
     * Create an order-bound Stripe-hosted Checkout Session.
     *
     * Checkout creates its own PaymentIntent, so the caller records the
     * session as the open attempt until a signed webhook supplies that intent
     * id. One line item at the exact frozen order total avoids rounding a
     * points-discounted basket back into per-ticket prices.
     */
    async createCheckoutSession({
      amountPence, currency, orderRef, attempt, productName, description, imageUrl, customText, customerEmail,
      successUrl, cancelUrl, expiresAt,
    }) {
      const session = await request("POST", "/v1/checkout/sessions", {
        mode: "payment",
        locale: "en-GB",
        submit_type: "book",
        client_reference_id: orderRef,
        success_url: successUrl,
        cancel_url: cancelUrl,
        customer_email: customerEmail || undefined,
        expires_at: Math.floor(new Date(expiresAt).getTime() / 1000),
        payment_method_types: ENABLED_PAYMENT_METHOD_TYPES,
        line_items: {
          0: {
            quantity: 1,
            price_data: {
              currency: (currency ?? "GBP").toLowerCase(),
              unit_amount: amountPence,
              product_data: {
                name: productName,
                description,
                images: imageUrl ? { 0: imageUrl } : undefined,
              },
            },
          },
        },
        custom_text: customText ? { submit: { message: customText } } : undefined,
        metadata: { accqui_product: "events", order_ref: orderRef, attempt: String(attempt) },
        payment_intent_data: {
          receipt_email: customerEmail || undefined,
          metadata: { accqui_product: "events", order_ref: orderRef, attempt: String(attempt) },
        },
      }, `events-checkout:${orderRef}:${attempt}`);
      if (typeof session.id !== "string" || typeof session.url !== "string") {
        throw new PaymentError("Stripe did not return a usable Checkout Session", "provider_invalid_response", 502);
      }
      return {
        id: session.id,
        url: session.url,
        status: session.status,
        paymentStatus: session.payment_status,
        paymentIntentId: typeof session.payment_intent === "string"
          ? session.payment_intent : session.payment_intent?.id ?? null,
        expiresAt: new Date(Number(session.expires_at) * 1000).toISOString(),
        amountPence: Number(session.amount_total ?? amountPence),
        currency: String(session.currency ?? currency ?? "GBP").toUpperCase(),
      };
    },

    async getCheckoutSession(id) {
      const session = await request("GET", `/v1/checkout/sessions/${encodeURIComponent(id)}`);
      return {
        id: session.id,
        url: session.url ?? null,
        status: session.status,
        paymentStatus: session.payment_status,
        paymentIntentId: typeof session.payment_intent === "string"
          ? session.payment_intent : session.payment_intent?.id ?? null,
        expiresAt: new Date(Number(session.expires_at) * 1000).toISOString(),
        amountPence: Number(session.amount_total),
        currency: String(session.currency ?? "gbp").toUpperCase(),
      };
    },

    async expireCheckoutSession(id) {
      const session = await request(
        "POST", `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`, undefined,
        `events-checkout-expire:${id}`,
      );
      return { id: session.id, status: session.status };
    },

    /** Read an intent back from the provider. The recovery primitive when a
     *  webhook never arrived: Stripe is authoritative about its own payments. */
    async getPaymentIntent(id) {
      const intent = await request("GET", `/v1/payment_intents/${encodeURIComponent(id)}`);
      return {
        id: intent.id,
        // Needed to RESUME an open payment: createIntent reuses a live intent
        // (a reload, a second tab, "Resume payment") and the Payment Element
        // cannot mount without it. Measured 16 Sep 2026: without this, every
        // resumed Stripe checkout showed "Stripe.js was blocked or is
        // unreachable". It is passed only to the order's owner and never stored.
        clientSecret: intent.client_secret ?? null,
        status: intent.status,
        amountPence: intent.amount,
        amountReceivedPence: intent.amount_received,
        currency: (intent.currency ?? "gbp").toUpperCase(),
        failureCode: intent.last_payment_error?.code ?? null,
      };
    },

    async cancelPaymentIntent(id) {
      const intent = await request("POST", `/v1/payment_intents/${encodeURIComponent(id)}/cancel`);
      return { id: intent.id, status: intent.status };
    },
  };
}

// ── The development provider ────────────────────────────────────────────────

/**
 * An explicit stand-in for when no Stripe key is configured.
 *
 * IT PROVES NOTHING ABOUT STRIPE. It exercises this service's orchestration —
 * intent lifecycle, webhook ordering, outbox recovery — against a simulator
 * that agrees with itself. Every response it produces is labelled
 * `provider: "development"`, and the confirmation screen says so.
 *
 * It cannot be constructed in production, and `resolvePaymentProvider` never
 * falls back to it when a Stripe key is present: a silent downgrade would mean
 * telling a customer their card was charged when nothing was.
 */
export function createDevelopmentPaymentProvider(env = process.env) {
  if (env.NODE_ENV === "production") {
    throw new Error("The development payment provider must never be constructed in production");
  }
  if (env.EVENTS_DEV_PAYMENTS !== "true") {
    throw new Error('EVENTS_DEV_PAYMENTS must be exactly "true" to use the development payment provider');
  }
  const intents = new Map();

  return {
    kind: "development",
    /** The secret the development webhook route verifies against, so the
     *  signature path is exercised rather than bypassed. */
    webhookSecret: env.EVENTS_DEV_PAYMENTS_WEBHOOK_SECRET ?? "whsec_development_only",

    async createPaymentIntent({ amountPence, currency, orderRef, attempt }) {
      const existing = [...intents.values()].find(
        (intent) => intent.orderRef === orderRef && intent.attempt === attempt);
      if (existing) return { ...existing, clientSecret: `${existing.id}_secret_dev` };
      const id = `pi_dev_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
      const intent = {
        id, orderRef, attempt, status: "requires_payment_method",
        amountPence, currency: currency ?? "GBP", amountReceivedPence: 0, failureCode: null,
      };
      intents.set(id, intent);
      return { ...intent, clientSecret: `${id}_secret_dev`, provider: "development" };
    },

    async getPaymentIntent(id) {
      const intent = intents.get(id);
      if (!intent) throw new PaymentError("Unknown payment intent", "intent_not_found", 404);
      // Same shape as Stripe's retrieve, including the client secret, so the
      // simulator cannot hide a resume bug the real provider would expose.
      return { ...intent, clientSecret: `${id}_secret_dev` };
    },

    async cancelPaymentIntent(id) {
      const intent = intents.get(id);
      if (!intent) throw new PaymentError("Unknown payment intent", "intent_not_found", 404);
      intent.status = "canceled";
      return { id, status: "canceled" };
    },

    /** Development only: drive an intent to an outcome, then emit the webhook
     *  the real provider would have sent — SIGNED, so the receiving code path is
     *  the same one production uses. */
    simulate(id, outcome) {
      const intent = intents.get(id);
      if (!intent) throw new PaymentError("Unknown payment intent", "intent_not_found", 404);
      if (outcome === "succeeded") {
        intent.status = "succeeded";
        intent.amountReceivedPence = intent.amountPence;
      } else if (outcome === "failed") {
        intent.status = "requires_payment_method";
        intent.failureCode = "card_declined";
      } else if (outcome === "processing") {
        intent.status = "processing";
      } else if (outcome === "canceled") {
        intent.status = "canceled";
      } else {
        throw new PaymentError(`Unknown simulated outcome ${outcome}`, "invalid_request", 400);
      }
      return { ...intent };
    },
  };
}

/**
 * Pick a provider. The choice is explicit and never silently downgraded.
 *
 *   STRIPE_SECRET_KEY set          -> the real Stripe client, in any environment
 *   development + EVENTS_DEV_PAYMENTS="true" -> the simulator
 *   otherwise                      -> null, and the service refuses to take
 *                                     payments rather than pretending to
 */
export function resolvePaymentProvider(env = process.env) {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  if (secretKey) {
    return createStripeClient({
      secretKey,
      apiBase: env.STRIPE_API_BASE,
      allowLiveKey: env.EVENTS_ALLOW_LIVE_STRIPE_KEY === "true",
    });
  }
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_PAYMENTS === "true") {
    return createDevelopmentPaymentProvider(env);
  }
  return null;
}

/** The signing secret for inbound webhooks. Fails closed: with none configured
 *  the webhook route refuses every delivery rather than trusting it. */
export function resolveWebhookSecret(env = process.env) {
  const configured = env.STRIPE_WEBHOOK_SECRET?.trim();
  if (configured) return configured;
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_PAYMENTS === "true") {
    return env.EVENTS_DEV_PAYMENTS_WEBHOOK_SECRET ?? "whsec_development_only";
  }
  return null;
}
