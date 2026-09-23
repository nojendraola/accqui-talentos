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
| Klarna, Clearpay and other BNPL | **Excluded for now.** Authorisation is prompt, but refunds and disputes run through the provider's own flow, which manual refund handling would have to cover |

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
mismatch is **recorded for review**, never settled — a test pins that an order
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
| `charge.refunded` / `charge.dispute.created` | **recorded for review** — refunds and disputes are handled manually; no workflow is to be built |
| anything else | recorded and ignored |
| an intent we have no record of | **recorded for review**, never guessed at |

## 5. The outbox, and why settlement is not inline

Settling calls the Rewards service. Inline, a Rewards outage would fail the
webhook, Stripe would retry, and meanwhile money would have been taken with
nothing recording that it settled.

Instead the webhook commits the decision and enqueues the work; a worker
completes it, retrying with exponential backoff. Delivery is at-least-once, which
is safe **because every action is idempotent**: settling twice commits the same
inventory move once and redeems the same points hold once. A test drains the same
item twice and asserts one ticket committed.

After twelve failures an item becomes `ABANDONED`. What that *means* depends on
what was abandoned, and the difference matters:

| Abandoned work | What happens |
| --- | --- |
| `SETTLE_ORDER` | **Nothing is released.** Money moved and the order did not finish; the seat stays held and a person must resolve it |
| `COMPLETE_POINTS_HOLD` | **The order is released.** It never became payable, so no payment attempt can exist against it and returning the seat strands nothing |

### The attention queue is a queue, not a notification

`GET /v1/staff/orders/attention` lists escalations and abandoned work.

**Nothing notifies anybody.** No email is sent, no alert is raised, no pager
fires. An item sits in that list until a human opens the list. An earlier
revision of this document and of the code described these as "escalated to a
person", which claimed an alerting path that does not exist — and the gap
between a queue and an alert is where money sits unnoticed.

Until notification is built, somebody has to check the queue on a schedule. The
API response says so itself, in a `notification: "NONE…"` field, so a reader of
the API cannot form the wrong impression either.

The recovery action is `POST /v1/staff/orders/outbox/{id}/retry`, which puts an
abandoned item back in the queue and resets its attempt count — a person
retrying has usually just fixed the thing that was broken. There is deliberately
**no endpoint that releases inventory for an abandoned settlement**: money moved,
and the correct response to that is never to give the seat away.

`POST /v1/orders/:id/payment/reconcile` is the recovery path when a webhook never
arrived at all: it asks Stripe, which is authoritative about its own payments,
and settles from the answer. It never releases anything.

### Staff control for an abandoned unpaid checkout

`POST /v1/staff/orders/:id/checkout/abandon` is the single staff operation for
an unpaid Stripe checkout a customer has left behind. It is not a refund or a
paid-order cancellation. The staff identity and administration grant are
rechecked by the Events service; the member is derived from the order and is
never accepted from the browser.

The operation cancels every non-terminal PaymentIntent through Stripe, retrieves
every intent again, and proceeds only when every one reports `canceled`. It then
uses the existing generation-fenced points release. Ticket inventory returns
only after Rewards confirms the hold released. A Stripe uncertainty fails with
all holds retained. A Rewards outage, refusal or order-state contradiction
returns a pending result with inventory still held and requires attention before
retry. Replays resume the same cancellation/release and cannot return points or
inventory twice.

## 6. Paid is not fulfilled

A settled order is `PAID` with `fulfilment_status = 'PENDING'`, and the customer
is told so in those words: *"Payment received. Your tickets are not issued yet."*

**Updated 16 September 2026:** settlement now enqueues `ISSUE_TICKETS`. Where the
development issuer is enabled, that item issues TEST tickets after re-checking the
observed payment and the points redemption, and only then sets `ISSUED`. See
[Events tickets](events-tickets.md). Without an issuer the item waits and the order
stays `PENDING`. The confirmation screen reads the order **from the database**, never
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

### What is missing here, exactly

Two independent things block Stripe test mode in this sandbox. Supplying
credentials alone would not be enough.

**1. No credentials.** Measured: no `STRIPE_*` variable is set, and there is no
`.env`, `.env.local` or any other env file in the repository.

**2. No egress to Stripe.** Measured with `curl`:

```
api.stripe.com -> HTTP 000   curl: (56) CONNECT tunnel failed, response 403
js.stripe.com  -> HTTP 000   curl: (56) CONNECT tunnel failed, response 403
```

The environment's proxy refuses `CONNECT` to both hosts, so the REST API is
unreachable and the browser cannot load Stripe.js. The Stripe CLI is also not
installed, so `stripe listen` cannot forward webhooks.

To unblock, on a machine that can reach Stripe:

1. install the Stripe CLI (`stripe login` uses a browser handshake — no key is
   typed or pasted anywhere);
2. export `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in the shell that runs
   the booking service, and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` in the shell
   that runs the website — or put them in `.env.local`, which is gitignored;
3. run `stripe listen --forward-to http://127.0.0.1:8100/v1/payments/webhook`
   and use the `whsec_` it prints.

Nothing above requires a key to be pasted into a chat, an issue or a commit.

## 8. What was tested against Stripe, and what was not

> **Updated 16 September 2026, one real Stripe TEST-mode payment.** On a Mac, against
> the "Accqui sandbox" test account (GB, GBP), a person entered Stripe test card 4242 in
> the real Payment Element and pressed Pay. Order `f14707d1`: 3 tickets, £30.00,
> 1,200 points. Evidence, checked independently of the browser, is in
> [LOCAL_STRIPE_HANDOFF §14](../LOCAL_STRIPE_HANDOFF.md#14-the-first-real-stripe-test-payment-16-september-2026).
> Rows below that the payment exercised are marked **Stripe test mode**. Everything
> else is unchanged and still simulated or stubbed.
>
> Two defects surfaced ONLY because of the real payment, and both are fixed: the Stripe
> payment step had no Pay button; and `charge.*` events were keyed on the charge id,
> escalating a false "unknown payment" for every payment and mis-describing
> refunds and disputes.

Original note (15 September): **Nothing was tested against Stripe.** No key existed in that
environment, so not one API call had been made — in test mode or otherwise.

| Area | Status |
| --- | --- |
| Webhook signature verification | **Real.** HMAC-SHA256 over `${t}.${body}` is Stripe's documented scheme and this implements it. Wrong secret, tampered body, re-serialised body, stale timestamp, rotation with multiple signatures and malformed headers all genuinely fail here as they would in production |
| Minimum amount, method behaviour | **Verified from Stripe's documentation**, not by calling the API |
| Request shape, API version pinning, idempotency keys | **Stripe test mode, one payment:** intent create (card only, automatic capture, metadata) and retrieve were accepted; retrieve is now also used to resume. Decline, 3-D Secure and refunds are still unexercised |
| Intent lifecycle, duplicate/stale/out-of-order handling, amount check, outbox retry and abandonment, reconciliation, "paid is not fulfilled" | **Really tested**, against real PostgreSQL — but with the **development provider**, a simulator that agrees with itself. These prove this service's orchestration, not Stripe |
| Payment Element rendering and submission | **Stripe test mode:** rendered from `js.stripe.com`, took test card 4242, `confirmPayment` succeeded (one charge, £30.00). The Pay button's busy state, decline message, retry and redirect are covered by `tests/e2e/events-pay-button.spec.ts` with a **fake Stripe.js** (4 tests), which is not Stripe evidence |
| Decline and retry, authentication required (abandoned), browser closure, redelivery, delayed delivery and worker restart, Rewards outage, cancel-vs-success races | **Stripe test mode, 16 Sep 2026**, with the fault-injected parts labelled; see [LOCAL_STRIPE_HANDOFF §15](../LOCAL_STRIPE_HANDOFF.md#15-bounded-stripe-test-mode-verification-16-september-2026). Authentication completed in a browser: pending |
| Webhook delivery via `stripe listen`, settlement, redemption, issuance | **Stripe test mode, one payment:** `payment_intent.succeeded` delivered once (200), applied once; settle, issue and deliver each ran once as the restricted worker role; the 1,200-point hold was redeemed once |
| The request this code sends to Stripe | **Asserted against a stub transport**, not against Stripe — `services/events-ticketing/test/stripe-requests.test.js`, 15 tests. Form encoding rather than JSON, `payment_method_types[0]=card` with no `automatic_payment_methods`, `metadata[…]` bracket syntax, the idempotency key `events-order:{orderRef}:{attempt}`, the pinned `stripe-version`, the key never appearing in a URL or body, path-encoded ids, and refusal separated from outage. This shows what we *construct*; it cannot show that Stripe accepts it |
| The payment surface in a real browser | **Really tested**, against the whole stack — `tests/e2e/events-payment.spec.ts`, 9 passing. See below |

### The browser evidence, and its limit

`tests/e2e/events-payment.spec.ts` runs the website, the booking service and
PostgreSQL together and drives the payment step with Chromium. It establishes,
in a browser:

* the pay page renders the amount the **service** computed from frozen pricing
  (2 × £12.00 → £24.00), not a figure the URL can edit;
* the payment surface contains **no** non-hidden input, textarea, contenteditable
  or file input — not "the card field is Stripe's", but no field of ours at all;
* with no Stripe key the panel says so in those words, makes no request to
  `stripe.com` and emits no `js.stripe.com` script tag;
* a settled order reads **"Payment received. Your tickets are not issued yet"**
  and shows no credential, barcode or QR;
* that state is reached with the **browser closed** — the order is settled by the
  webhook alone and the confirmation is opened afterwards, in a new page;
* revisiting `/pay` for a paid order refuses rather than offering to pay twice.

**The hydration failure, and what it actually was.** An earlier run of this
suite reported that `next dev` "never hydrates in this sandbox" and skipped the
one test needing an event handler. That conclusion was wrong, and the way it was
reached is worth recording because the same trap is easy to fall into again.

The symptom: every page rendered, and nothing was interactive. No React root
attached to `document`, client-only components never appeared, buttons did
nothing. The one visible anomaly was the dev client's HMR WebSocket failing with
`ERR_INVALID_HTTP_RESPONSE`, so that looked like the cause.

It was not. Bisecting downwards:

| Test | Result |
| --- | --- |
| A two-file app — one layout, one client component, no CSS, no config, no middleware, none of this repository | still did not hydrate |
| The **production build** of that same app, same browser | **hydrated** |
| Turbopack dev vs webpack dev | both failed |
| `window.WebSocket` stubbed to open successfully | **still did not hydrate** — so the WebSocket was never the cause |
| A raw WebSocket upgrade from Node to the same dev server | `HTTP/1.1 101 Switching Protocols` — the server was fine all along |

The actual cause was in the dev server's own output, one line that had been
scrolling past: `Blocked cross-origin request to Next.js dev resource
/_next/webpack-hmr from "127.0.0.1"`. **Next 16 blocks cross-origin access to
dev resources**, and "cross-origin" includes reaching the dev server at
`127.0.0.1:PORT` when it considers itself `localhost:PORT`. Node's handshake
succeeded because it sent no `Origin` header; the browser's was blocked. Proof:
the same page at `http://localhost:3555/` hydrated and at
`http://127.0.0.1:3555/` did not.

The fix is `allowedDevOrigins: ["127.0.0.1", "localhost", "[::1]"]` in
`next.config.ts`, so either spelling works. `/hydration-probe` is a dev-only
route that answers the question in two seconds, and it exists so nobody spends
another afternoon on this.

With that fixed, the browser evidence includes the on-page *Simulate* button and
the whole `events-journey` suite (37 passing), which exercises the quantity
control, the points slider, the price floor and client-side navigation.

None of this is Stripe evidence. The provider throughout is the development
simulator.

### Turning this into real evidence

Configure a test-mode key as in §7, run `stripe listen`, complete a payment with
card `4242 4242 4242 4242`, and confirm the order reaches `PAID` with
`fulfilment_status = 'PENDING'`. Until somebody has done that, **this is an
implementation against a documented API, not a proven integration**, and should
not be described as one.

The scenarios still owed real Stripe evidence, none of which can be produced
here: successful payment, decline and retry, the 3-D Secure
authentication-required flow, duplicate and delayed webhook delivery, browser
closure mid-payment against a real intent, a Rewards failure after a real
payment, cancellation/late-success races, amount and currency mismatch, and
recovery if the same order is charged twice.

## 9. Rollback

004 is additive. Rolling back means not deploying it; it does not mean dropping
`payment_intents`, which would destroy the record of money moving.

To stop taking payments without touching data, start the service with no
`STRIPE_SECRET_KEY` and without `EVENTS_DEV_PAYMENTS`. The provider resolves to
`none`, the payment routes answer `503`, and every existing order, its held
inventory and its points hold are untouched. Orders already paid stay paid.
