# Events tickets: development issuance and My tickets

Status: **development increment, 16 September 2026.** It issues **test tickets**
under a development signing key, runs behind development-only switches, and
cannot be constructed in production. It is not a production ticketing system,
it is not launch approval, and it authorizes no deployment, hosted migration,
live payment or merge.

Not in this increment (each is a separate milestone): the offline scanner and
its O1/O2/O3 policies, admission, refunds and ticket invalidation, production
signing keys and Secret Manager, a real email provider, identity migration, and
any mobile change.

---

## 1. Reconciling this with the existing design and code

The contract in `events-ticketing-v1.md` was written before orders and payments
were built. The implementation diverged from it in places. Tickets follow **the
code that exists**, and the differences are listed here rather than resolved
quietly.

| # | Contract says | Code actually has | Decision for tickets |
| --- | --- | --- | --- |
| C1 | Order `… → FULFILLING → CONFIRMED` | `orders.status` ends at `PAID`; `fulfilment_status` is `PENDING`/`ISSUED` (migration 004) | Use what exists. Issuance sets `fulfilment_status = 'ISSUED'`. No `CONFIRMED` status is added |
| C2 | "transaction commits inventory, inserts tickets, confirms order" in one step | `markPaid` commits inventory and redeems points; a separate step is needed for tickets | Issuance is a separate, durable outbox step (`ISSUE_TICKETS`) enqueued by settlement. A crash between the two leaves an order `PAID` with an issuance item pending, never a half-issued order |
| C3 | Tickets require "verified cash and committed redemption" | `PAID` does **not** prove a payment: the staff **development settle** endpoint (`POST /v1/staff/orders/:id/settle`) sets `PAID` with no payment at all | **Material.** Issuance does not key on `PAID` alone. PostgreSQL refuses an issuance unless the order has a `SUCCEEDED` payment intent whose received amount equals the order's frozen `payable_pence`. A development settlement can never produce a ticket |
| C4 | Points: committed redemption | `points_hold_status` stays `HELD` after redemption; the database has no record that Rewards redeemed | Before issuing, the issuer asks Rewards (`inspect`) and requires `REDEEMED` for exactly the order's hold and points. The confirmed hold id is stored on the issuance, and a trigger requires it whenever `points_applied > 0` |
| C5 | "No external network call inside the SQL lock transaction" | `markPaid` calls `rewards.redeem` inside its transaction (pre-existing) | **Surfaced, not changed here.** Issuance itself does its Rewards call and signing *before* opening its transaction |
| C6 | Ticket `ACTIVE → USED / INVALIDATED` | nothing | Only `ACTIVE` exists, and a CHECK allows only `ACTIVE`. USED belongs to admission (scanner) and INVALIDATED to refunds; each adds its own migration |
| C7 | Separate runtime roles | `ticketing_worker` has only `SELECT` on `orders`, yet the worker settles orders (pre-existing gap) | Ticket grants follow the existing pattern (`ticketing_api` writes, worker and readonly read). **The worker grant gap is surfaced, not fixed here**; it matters once roles log in separately |
| C8 | QR "P-256/SHA-256, strict canonical bytes" | no QR, only `DemoQr` (explicitly not a QR code) | Implemented as specified, plus a **trust domain** in both the signed bytes and the key registry (§3) |
| C9 | My tickets: "per-ticket credentials only after fulfillment", owner-only | sample page | Service routes filter on `member_ref` inside SQL. **The member identity is still the development header** (`development-unverified`); ownership is enforced against that identity, and production identity remains ID-01 |
| C10 | "Signing and asset failures remain retryable before exposing ACTIVE credentials. Email failure changes delivery state only" | nothing | As specified: signing happens before the transaction, and delivery lives in its own table and outbox item and never touches tickets |

Two further consequences are recorded but not acted on:

* **Refunds and disputes.** `charge.refunded` is escalated (existing). A refunded
  order's tickets stay `ACTIVE` because invalidation does not exist. Development
  tickets admit no one, so nothing is harmed now. There is no refunds milestone (refunds
  are handled manually, DECISIONS 16 September 2026), so how a manual refund reaches the
  scanner's ticket list is an open scanner question.
* **ES256 signature malleability.** A second valid signature for the same ticket
  can be derived from a first. Uniqueness is therefore enforced on
  `(order_id, ordinal)` and on `ticket id`, never on the credential text, and
  the future scanner must key admission on the ticket id.

## 2. When a ticket is issued

```
webhook (verified) ──► payment_intents SUCCEEDED + SETTLE_ORDER enqueued
worker SETTLE_ORDER ─► markPaid (inventory committed, Rewards redeem) ─► ISSUE_TICKETS enqueued
worker ISSUE_TICKETS ► checks ─► sign N credentials ─► ONE transaction:
                        ticket_issuances row + N tickets + fulfilment ISSUED
                        + ticket_deliveries row + DELIVER_TICKETS enqueued + audit
worker DELIVER_TICKETS ► development mail capture (file on disk) ─► CAPTURED
```

The browser reaching a success URL does nothing. The confirmation page and My
tickets read `fulfilment_status` and the tickets **from the database**.

**Checks before signing, in order:** the order exists and is `PAID`; it has a
`SUCCEEDED` intent with `amount_received_pence = payable_pence`; if points were
applied, Rewards reports that order's hold as `REDEEMED` with the same hold id
and point count; an issuer is configured. Any failure throws, so the outbox
retries with backoff, and after 12 attempts the item waits in the attention
queue. **Nothing is released**, because the money moved.

**What the database enforces on its own**, so a future code path cannot skip it:

* `ticket_issuances.order_id` is the PRIMARY KEY: one issuance per order.
* `tickets (order_id, ordinal)` is UNIQUE and references
  `order_lines (order_id, ordinal)`: one ticket per frozen order line, and no
  ticket for a line that does not exist.
* A BEFORE INSERT trigger on issuances re-checks `PAID`, the succeeded
  amount-matched intent, `ticket_count = quantity`, the points confirmation and
  the key's trust domain.
* A BEFORE INSERT trigger on tickets requires the ticket's event, member, key
  and trust domain to match its order and issuance.
* A DEFERRED constraint trigger requires exactly `ticket_count` tickets at
  commit: an issuance cannot commit partially.
* `fulfilment_status` may become `ISSUED` only with an issuance row, and never
  goes back to `PENDING`.
* Issuances, tickets and signing keys are immutable (UPDATE and DELETE are
  refused).

**Concurrency.** Two workers issuing the same order both sign, but only one
wins the issuance insert (`on conflict do nothing`). The loser rolls back and
returns the winner's tickets. Credentials are signed before the transaction, so
the losing set simply never exists.

## 3. The credential

A standard QR code (byte mode, error correction M) containing ASCII text:

```
ACQT1.<TD>.<keyId>.<ticketId>.<eventId>.<signature>
```

* `TD`: trust domain code. `DEV` is the only value this increment can produce.
* `keyId`: `dev-` plus the first 16 hex characters of SHA-256 over the public
  key's SPKI DER.
* `ticketId`, `eventId`: lowercase UUIDs.
* `signature`: ES256 (ECDSA P-256 with SHA-256) in IEEE P1363 `r‖s` form
  (64 bytes, the Web Crypto encoding), base64url without padding.

The signed bytes are the UTF-8 of `ACQT1|<TD>|<keyId>|<ticketId>|<eventId>`.
There is no JSON, so there is no canonicalisation ambiguity, and the parser
refuses anything that does not match a strict pattern.

No name, email, price or member reference is in the code. A generic phone camera
can read it; only an Accqui verifier can decide anything about it.

**Verification order:** strict parse → trust domain equals the verifier's
configured domain → key id is known **in that domain** → signature → event id
equals the event being checked. A verifier configured for `PRODUCTION` rejects a
`DEV` credential at step 2, before it looks up any key. The key registry
(`ticket_signing_keys.trust_domain`) is also constrained to `DEVELOPMENT` in this
migration, so a development key cannot be registered as anything else.

**A valid signature is not admission.** The staff verification endpoint returns
signature and event checks only, and says so. Admission, used state and offline
packs belong to the scanner milestone.

### Keys

* The **private** key is a PEM file on the server
  (`EVENTS_DEV_TICKET_SIGNING_KEY_FILE`), created by
  `local/bin/04-ticket-key.sh` in `~/.accqui-local/keys` with mode 600. It is
  never in the repository, the database, a response or a log.
* The **public** key is registered in `ticket_signing_keys` as a JWK (a CHECK
  refuses a `d` member, so a private JWK cannot be stored) and served at
  `GET /v1/ticket-verification-keys`, labelled `DEVELOPMENT`. This is the
  endpoint the future offline scanner would use to build its key set.
* `resolveTicketSigner` returns `null` when `NODE_ENV=production`, **whatever
  else is set**, and otherwise requires `EVENTS_DEV_TICKET_ISSUANCE=true` and a
  P-256 key. Production signing (Secret Manager or KMS, production trust domain,
  rotation) is future work and must add its own trust domain value by migration.

## 4. My tickets

* `GET /v1/me/tickets`: the member's issued orders, each with its tickets.
* `GET /v1/orders/:id/tickets`: one order. Someone else's order is `404`,
  identical to a non-existent one.

Both filter on `member_ref` **in the SQL `WHERE` clause**, the same rule orders
already follow. The website calls them server to server with the development
member reference; the browser never names a member.

The page stays inside the Partners/Events layout (`/app/events/tickets`), so the
approved route-scoped shortcut is unchanged. Each ticket shows a **TEST TICKET ·
NOT VALID FOR ENTRY** label, rendered by the QR component itself so a caller
cannot omit it. When the booking service is not configured, the existing sample
page and `DemoQr` placeholder remain as they were.

## 5. Email: development capture only

* `ticket_deliveries` has one row per issued order: `PENDING → CAPTURED`, with
  attempts and the last error. `FAILED` is reserved for an abandoned delivery.
* The `DELIVER_TICKETS` outbox item renders from the **stored** tickets. It never
  creates, re-signs or re-issues one.
* The development adapter writes `<orderId>.html` and `<orderId>.json` to
  `EVENTS_DEV_MAIL_CAPTURE_DIR` (default `~/.accqui-local/mail`). **Nothing is
  sent.** Open the `.html` file in a browser to preview it.
* The message links to My tickets and lists ticket references. It deliberately
  does **not** contain the QR credentials, so a forwarded email is not a set of
  tickets.
* A delivery failure records the error and retries. Tickets, `fulfilment_status`
  and My tickets are untouched.
* **A real email provider is NOT integrated.** With no adapter, delivery items
  retry and then wait in the attention queue; entitlement is unaffected.

## 6. Switches

| Variable | Process | Effect |
| --- | --- | --- |
| `EVENTS_DEV_TICKET_ISSUANCE=true` | Events + worker | enables the development issuer (never in production) |
| `EVENTS_DEV_TICKET_SIGNING_KEY_FILE` | Events + worker | path to the P-256 private key PEM |
| `EVENTS_DEV_MAIL_CAPTURE_DIR` | worker (+ Events for simulate) | where captured messages are written (never in production) |
| `EVENTS_DEV_MAIL_CAPTURE_FAIL=true` | worker | makes capture fail, to demonstrate that delivery failure leaves tickets intact |

Without the issuance switch, a paid order keeps `fulfilment_status = 'PENDING'`
and its `ISSUE_TICKETS` item retries and then waits for a person. That is the
honest state of a system with no issuer.

## 7. Evidence

See §8 of `LOCAL_STRIPE_HANDOFF.md` for which payments were simulated and which
went through Stripe. The tests in `services/events-ticketing/test/tickets.test.js`
run against real PostgreSQL with the development payment provider and the
development Rewards adapter; `tests/unit/events-ticket-qr.test.ts` decodes
rendered QR matrices with an independent decoder. Neither is evidence about
Stripe, a production key or a real phone scanner.
