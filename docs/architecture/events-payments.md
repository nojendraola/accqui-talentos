# Events payments — Stripe test checkout and durable orchestration

Migration 004, the payment provider seam, webhook orchestration, the durable
outbox, and the customer payment step.

**No Stripe call has been made.** No key exists in this environment. Everything
below is implemented against Stripe's documented REST API and verified against a
development provider; §8 says exactly what that does and does not establish.

---

## 1. Provider and payment methods

**Accqui's regular Stripe Payments account, not Stripe Connect.** Accqui is the
merchant of record for ticket sales; there is no connected-account split to a
venue or promoter, so none of Connect's complexity buys anything here.

**Only `card` is enabled**, and the list is explicit rather than
`automatic_payment_methods`. This is the one material tradeoff in the increment
and it deserves the space:

Stripe's **delayed-notification** methods — Bacs Direct Debit, SEPA Direct
Debit, Pay by Bank, bank transfers, Konbini, OXXO, Boleto — take days to reach a
definitive outcome. Stripe's own guidance is to delay fulfilment until funds
arrive; SEPA typically settles in about five business days and a charge can stay
pending for up to fourteen.

For this product that is not "slower", it is **incompatible**. Accqui's inventory
is scarce, and a hold is never released by a timer. A delayed-notification
payment would hold a seat, and the member's points, for a fortnight while the
outcome stayed unknown — and the alternative, releasing it, is the thing the
whole reservation design forbids.

So the method list is a code constant. With `automatic_payment_methods`, someone
enabling Bacs in the Stripe Dashboard would silently attach a multi-day
settlement to a scarce-inventory reservation, with no code change and no review.
An explicit list makes that a pull request.

| Considered | Verdict |
| --- | --- |
| `card` (incl. Apple Pay, Google Pay, Link, which settle as cards) | **Enabled.** Definitive outcome in seconds |
| Bacs, SEPA, Pay by Bank, bank transfer, Konbini, OXXO, Boleto | **Excluded.** Days to a definitive outcome; incompatible with a never-timer-released hold |
| Klarna, Clearpay and other BNPL | **Excluded for now.** Authorisation is prompt, but refunds and disputes run through the provider's own flow, which the unbuilt cancellation workflow would have to understand first |

**Automatic capture**, not manual. Manual capture would add a fourth state
(`requires_capture`) and an authorisation that expires on Stripe's clock. The
reservation model already has exactly one definitive-outcome rule and does not
need a second timer inside it.

**Minimum chargeable amount: £0.30 for GBP**, which is Stripe's published
minimum. This is a *provider* limit and stays a different rule, with a different
refusal, from an event's own price floor — a 5p ticket with a 5p floor satisfies
Accqui's rule completely and still cannot be charged.
([Stripe: supported currencies](https://docs.stripe.com/currencies))

## 2. No new dependency, and no raw card handling

The integration calls Stripe's REST API with `fetch` and verifies webhook
signatures with `node:crypto`. The service still has exactly one runtime
dependency (`pg`). A payment path is the last place to widen a supply chain
casually.

Card details are entered into **Stripe's own Payment Element**, rendered in
Stripe-hosted iframes. The server sees a PaymentIntent id and an amount, never a
card number, and there is no input anywhere in the payment surface that could
accept one. `js.stripe.com` is loaded from Stripe's domain because self-hosting
it is unsupported and would pull Accqui into PCI scope.

## 3. The amount is never taken from a request

`payment_intents.amount_pence` is copied from the order's frozen `payable_pence`
inside a transaction. The browser sends no amount and there is no parameter to
send one in.

The webhook then **compares what Stripe says it collected against that copy**. A
mismatch is escalated to a person, never settled — a test pins that an order
"paid" £1 short stays unsettled with its seat still held.

## 4. Webhooks: verified, then ordered, then acted on

**Verified.** HMAC-SHA256 over `${timestamp}.${rawBody}`, constant-time compare,
a 300-second replay window, and support for several `v1` signatures so a secret
rotation does not drop deliveries. The raw bytes are used: parsing to JSON and
re-serialising changes them, and every signature then fails. An unverified
delivery is refused and **never acknowledged**.

**Duplicates.** `payment_events.provider_event_id` is `UNIQUE`. Winning the
insert is the right to process; losing it means somebody already did. Providers
retry, and they retry the same event id.

**Out of order.** Delivery order says nothing about event order, so the handler
compares Stripe's own `created` timestamps against `last_event_at` on the intent.
A late-delivered `processing` cannot overwrite a `succeeded`. Terminal is
terminal regardless: a *newer* failure event for an already-succeeded payment is
recorded as stale, not applied.

**Everything durably recorded answers 200**, including events deliberately
ignored, because a non-2xx earns a retry and retrying something we already
decided about is noise. Only a failure to verify, or to record, may fail.

| Event | Action |
| --- | --- |
| `payment_intent.succeeded` | amount checked, then **enqueued** for settlement |
| `payment_intent.processing` | recorded. Nothing released — unknown means wait |
| `payment_intent.payment_failed` / `canceled` | attempt cleared, order back to `RESERVED`. **Seat and points kept** |
| `charge.refunded` / `charge.dispute.created` | **escalated** — these need the cancellation workflow, which is not built |
| anything else | recorded and ignored |
| an intent we have no record of | **escalated**, never guessed at |

## 5. The outbox, and why settlement is not inline

Settling calls the Rewards service. Inline, a Rewards outage would fail the
webhook, Stripe would retry, and meanwhile money would have been taken with
nothing recording that it settled.

Instead the webhook commits the decision and enqueues the work; a worker
completes it, retrying with exponential backoff. Delivery is at-least-once, which
is safe **because every action is idempotent**: settling twice commits the same
inventory move once and redeems the same points hold once. A test drains the same
item twice and asserts one ticket committed.

After twelve failures an item becomes `ABANDONED`. **That is not "give up and
release".** It means a person must look: money moved and the order did not
finish, which is precisely when an automatic action would be wrong. The seat
stays held. `GET /v1/staff/payments/attention` is that queue.

`POST /v1/orders/:id/payment/reconcile` is the recovery path when a webhook never
arrived at all: it asks Stripe, which is authoritative about its own payments,
and settles from the answer. It never releases anything.

## 6. Paid is not fulfilled

A settled order is `PAID` with `fulfilment_status = 'PENDING'`, and the customer
is told so in those words: *"Payment received. Your tickets are not issued yet."*

Ticket issuance does not exist. No code path sets `ISSUED`, and a test asserts
none does. The confirmation screen reads the order **from the database**, never
from the fact that a browser landed on a success URL — arriving at a URL must
never be what creates a ticket, and the screen says that too.

## 7. Configuring Stripe test mode — securely

**Never paste a secret key into a chat, an issue, a pull request or a commit.**
Nothing in this repository needs you to reveal one, and a key pasted anywhere it
can be read must be rolled.

You need three values from the Stripe Dashboard **in test mode**:

| Variable | Where it comes from | Secret? |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | Developers → API keys → *Secret key* (`sk_test_…`) | **Yes** |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | same page, *Publishable key* (`pk_test_…`) | No — it is designed to be public |
| `STRIPE_WEBHOOK_SECRET` | printed by `stripe listen`, or the endpoint's *Signing secret* (`whsec_…`) | **Yes** |

Locally, put the secrets in a file the repository already ignores — `.env.local`
is in `.gitignore` — or export them in your shell. Do not commit them.

```bash
# Forward test-mode webhooks to a local service. Prints the whsec_ to use.
stripe listen --forward-to http://127.0.0.1:8100/v1/payments/webhook
```

For a hosted environment, the secrets belong in **Secret Manager** with the
service account granted `secretAccessor`, injected as environment variables at
deploy time — the same pattern the Rewards service already uses for its database
password. They must never appear in `netlify.toml`, a workflow file, or an image.

Guards that already exist: a key beginning `sk_live_` is **refused** unless
`EVENTS_ALLOW_LIVE_STRIPE_KEY=true`, because this integration is authorised for
test mode only; and with no `STRIPE_WEBHOOK_SECRET` the webhook route refuses
every delivery rather than trusting it.

## 8. What was tested against Stripe, and what was not

**Nothing was tested against Stripe.** No key exists in this environment, so not
one API call has been made — in test mode or otherwise.

| Area | Status |
| --- | --- |
| Webhook signature verification | **Real.** HMAC-SHA256 over `${t}.${body}` is Stripe's documented scheme and this implements it. Wrong secret, tampered body, re-serialised body, stale timestamp, rotation with multiple signatures and malformed headers all genuinely fail here as they would in production |
| Minimum amount, method behaviour | **Verified from Stripe's documentation**, not by calling the API |
| Request shape, API version pinning, idempotency keys | **Written to the documented API. Unexercised.** A field name or response shape could still be wrong |
| Intent lifecycle, duplicate/stale/out-of-order handling, amount check, outbox retry and abandonment, reconciliation, "paid is not fulfilled" | **Really tested**, against real PostgreSQL — but with the **development provider**, a simulator that agrees with itself. These prove this service's orchestration, not Stripe |
| Payment Element rendering | **Unexercised.** No publishable key, and `js.stripe.com` is unreachable from this sandbox |

To convert this into real evidence: configure a test-mode key as in §7, run
`stripe listen`, complete a payment with card `4242 4242 4242 4242`, and confirm
the order reaches `PAID` with `fulfilment_status = 'PENDING'`. Until somebody has
done that, **this is an implementation against a documented API, not a proven
integration**, and should not be described as one.

## 9. Rollback

004 is additive. Rolling back means not deploying it; it does not mean dropping
`payment_intents`, which would destroy the record of money moving.

To stop taking payments without touching data, start the service with no
`STRIPE_SECRET_KEY` and without `EVENTS_DEV_PAYMENTS`. The provider resolves to
`none`, the payment routes answer `503`, and every existing order, its held
inventory and its points hold are untouched. Orders already paid stay paid.
