# Events orders and durable inventory reservations

Migrations **002** and **003**, the orders service surface, the development Rewards
adapter, and the finality boundary that is the reason this increment exists.

Applied and verified against local PostgreSQL 16.13. **Nothing is provisioned in GCP.**
No payment provider is connected, no ticket is issued, and no points move in the Accqui
Rewards ledger.

---

## 1. The rule this increment exists to enforce

> **Inventory is never returned to sale because a timer fired.**

A reservation carries `reservation_expires_at`. That column is written, reported, and used
to order a staff queue — and is **never** used to release anything. There is no sweeper, no
scheduled job, no `expireOrders()`, and no `order_release_reason` meaning "it got old".

The reasoning is an asymmetry, not a preference:

- **Releasing too early** re-sells a seat whose payment then lands. Now two people hold one
  ticket, one of them has been charged for it, and the fix is a refund and an apology.
- **Holding too long** costs a customer the temporary use of some points and a seat that
  nobody has bought. The fix is a person reading a queue.

One of those is recoverable and the other is a financial incident, so the system errs
towards holding. The same asymmetry drives the Rewards points contract
(`nojendraola/accqui-mobile` PR #5), where a hold is likewise never released by the clock.

### How a reservation actually ends

A release requires the Events service to **state a reason**:

| Reason | Asserts |
| --- | --- |
| `PAYMENT_FAILED` | the provider returned a definitive failure |
| `PAYMENT_ABANDONED` | the attempt was definitively cancelled with the provider |
| `CUSTOMER_CANCELLED` | cancelled before any payment attempt |
| `ORDER_EXPIRED_UNPAID` | **no attempt was ever started** and the window closed |
| `EVENT_CANCELLED` | the event itself was cancelled |

`ORDER_EXPIRED_UNPAID` is the one that looks like a timer and is not: it additionally
asserts that nothing was ever attempted, and `orders_expiry_reason_is_honest` plus the
repository refuse it for an order that reached `PENDING_PAYMENT`. So "it expired" cannot be
used to paper over an unknown provider outcome.

While an order carries a `payment_attempt_ref`, release is refused at **any** age. That is
stated twice, independently:

- in the repository, as `payment_in_flight`;
- in the database, as `CHECK (status <> 'RELEASED' OR payment_attempt_ref IS NULL)`.

### When the outcome is genuinely unknown

A lost webhook or a provider outage leaves an order that may or may not have been paid.
**The hold stays held and is escalated.** `GET /v1/staff/orders/overdue` is the escalation:
a **read**, for a person, that releases nothing and has no counterpart endpoint that acts
on it in bulk. Each row is a decision — confirm with the provider that no payment can land,
then release with the reason that actually applies.

### Proved, not asserted

`test/orders.test.js`, against real PostgreSQL:

- an order whose window is forced two hours into the past is still `RESERVED`, is reported
  `overdue: true`, and its tickets are **still held**;
- that same expired order **still settles**, and the seats move from `held` to `committed`
  — the case that would have been a double-sale had a timer run;
- release is refused at any age while an attempt is open, including by direct `UPDATE`;
- every release reason that means "it got old" is refused, and no such reason exists;
- the overdue queue changes nothing that it lists.

---

## 2. The event price freeze that was removed

Migration 001 refused to change `minimum_pence` once an event left `DRAFT`. **That was not
approved and it was the wrong mechanism.**

The requirement is to freeze the per-ticket pricing a customer **accepted**. An acceptance
lives on an order, and when 001 was written there was no order table, so the guarantee was
put on the nearest available column — the parent event. That forbids ordinary commercial
acts (a promotion, a correction, dropping a floor on a slow-selling event) which no
committed order can be harmed by. It was also inconsistent: `regular_pence` was never
frozen, so the headline price could move freely while the floor could not.

**002 replaces it:**

| | |
| --- | --- |
| Floor and price | editable in any non-terminal state |
| `events_floor_le_price` | **stays** — arithmetic, not policy: a floor above the price makes the discount ceiling `q × (R − M)` negative |
| `pricing_version` | new column, bumped **only** when `regular_pence` or `minimum_pence` changes |
| `version` | still bumps on every audited edit, so a venue-address typo does not invalidate open quotes |
| A stale quote | refused `409 pricing_changed`, with the new numbers — **never silently repriced** |
| A committed order | untouched: it carries its own copy |

### Where the freeze actually lives now

`ticketing.order_lines` — one row per ticket, written once and **immutable by trigger**,
with no `UPDATE` or `DELETE` privilege granted to any runtime role. `ticketing.orders`
freezes its own priced columns through an explicit list in `guard_order_transition()`.

> A migration that adds another priced column **must** extend that list, or the column is
> mutable after the customer accepted it. This is the same failure the property domain hit
> with `property_media_guard()` in migration 0032.

Per-ticket rather than per-order because the discount does not divide evenly: 5p across 3
tickets is 2/2/1, and which ticket carries the extra penny has to be decided once and
recorded, or a single-ticket refund is a guess.

### The pricing rule is structural

Three CHECKs re-state it so no code path can write an order that breaks it:

```sql
discount_pence * 2 = points_applied                            -- 200 points = £1
payable_pence     = regular_pence * quantity - discount_pence  -- the total is the lines
payable_pence    >= minimum_pence * quantity                   -- THE FLOOR
```

`src/order-pricing.js` duplicates the rule that `src/lib/events/pricing.ts` implements for
the browser, because the service cannot import TypeScript from the app. **Neither copy is
trusted**: a drift between them cannot produce an invalid order, only a different valid
distribution, and the tests pin the worked examples both must agree on.

---

## 3. The complete order state machine

```
RESERVED ──► PENDING_PAYMENT ──► PAID ──► REFUNDED
   │              │    │                (terminal)
   │              │    └──► RESERVED      (attempt cleared with a definitive outcome)
   │              ▼
   └──────────► RELEASED (terminal)
   └──► PAID  (settlement without a recorded attempt)
```

Enforced by `guard_order_transition()`, so an illegal move is refused even from a console
session during an incident. `RELEASED` and `REFUNDED` are terminal; there is no path back
from `RELEASED`, because the points were returned and a new order is the honest answer.

### The event state machine, for completeness

You asked to see this in full and to confirm cancellation is direct. It is:

| From | `PUBLISHED` | `SALES_CLOSED` | `CANCELLED` |
| --- | --- | --- | --- |
| `DRAFT` | ✅ | ❌ | ✅ **direct** |
| `PUBLISHED` | — | ✅ | ✅ **direct** |
| `SALES_CLOSED` | ❌ (no reopen) | — | ✅ **direct** |
| `CANCELLED` | ❌ | ❌ | ❌ (terminal) |

**Cancellation needs no intermediate state from anywhere.** A live event can be cancelled
without first closing sales — an incident is not paperwork. The only things cancellation
cannot do are happen twice or be undone.

**Open decision:** cancelling an event that has committed orders has **no** refund or
points-reversal behaviour, because refunds do not exist yet. Nothing is invented here.

---

## 3a. The reservation sequence

The agreed workflow is: **durably reserve inventory, commit that local
transaction, then reserve points through Rewards outside the database lock.**
No inventory transaction is ever held open across a network call. This is what
the code does, in this order:

| Step | What happens | Transaction? | Network? |
| --- | --- | --- | --- |
| 1 | **Replay.** An idempotency key already recorded returns its original order and stops | read only | no |
| 2 | **Reads.** The event, the member's Rewards balance, the frozen price, whether the order is chargeable. Nothing is written, so a failure here orphans nothing | read only | yes (Rewards read) |
| 3 | **Reserve and commit.** One transaction: the conditional inventory `update`, the order row with `points_hold_status = 'PENDING'` (or `'NOT_REQUIRED'`), its lines, the idempotency record, and a `COMPLETE_POINTS_HOLD` outbox item — then **commit** | yes | **no** |
| 4 | **Hold the points.** `completePointsHold()` calls Rewards **outside any transaction** and moves the order to `HELD` | no | yes |

### What each crash leaves behind

A crash between 3 and 4 leaves an order at `RESERVED` / `PENDING` holding
inventory and no points. That is recoverable in both directions and, crucially,
**no payment attempt can exist yet**, because of one constraint:

```sql
alter table ticketing.orders
  add constraint orders_payable_needs_points_held check (
    status not in ('PENDING_PAYMENT','PAID','REFUNDED')
    or points_hold_status in ('NOT_REQUIRED','HELD'));
```

An order cannot become payable until its points are actually held. So the
recovery path can release it knowing nobody could have been charged.

The `COMPLETE_POINTS_HOLD` outbox item, committed in the same transaction as the
reservation, is what makes step 4 survive a restart. On retry,
`completePointsHold()` asks Rewards `inspect` **first**, so a hold that was
created just before the crash is adopted rather than duplicated.

### A lost response is not a failed call (migration 006)

The first version of this recovery released the seat once the completion item
was abandoned, reasoning that an order which never became payable cannot strand
anything. The first half is true and the database enforces it. The second half
was **wrong**, and the case it missed is the ordinary one:

> `rewards.reserve` **succeeds** and its response is lost — a timeout, a reset, a
> process killed between the write and the read. Our side sees a transport error
> and cannot tell that apart from a call that never landed. Twelve such attempts
> later the order was released and the member's points stayed held in the Rewards
> ledger, against an order nothing was looking at any more.

So abandoning `COMPLETE_POINTS_HOLD` now **releases nothing**. It enqueues
`RECONCILE_POINTS_HOLD`, and `resolveUnheldOrder()` is the only path that may
release such an order:

1. `rewards.inspect` for this order. If it throws, **throw** — the item retries
   and the seat stays held. "We could not ask" must never become "there is
   nothing to release".
2. Not known → Rewards holds nothing. Release the seat.
3. `HELD` → `rewards.release()` first; a `hold_released` refusal counts as
   success. Only then release the seat.
4. `RELEASED` → release the seat.
5. `REDEEMED`, or any status this code does not recognise → **throw**. An order
   that never became payable cannot have had its points spent; releasing the
   seat would tidy the contradiction away.

Abandoning `RECONCILE_POINTS_HOLD` releases nothing at all. The seat stays held
and the item appears in the attention queue, where `POST
/v1/staff/payments/outbox/:id/retry` can re-queue it. Holding a seat too long is
a service problem; stranding somebody's points is a ledger problem, and the
ledger wins.

When the release does happen it records `POINTS_HOLD_FAILED`, sets
`points_hold_status = 'FAILED'` and **preserves** `points_applied` so the record
still says what the customer accepted. It acts only while the order is still
`RESERVED` / `PENDING` — never an order that reached payment.

`completePointsHold()` also checks the row count of its own `HELD` update. If the
order moved out of `PENDING` mid-flight, that update affects no rows; treating
that as success would leave a freshly taken hold belonging to nothing, so it
enqueues reconciliation instead.

`SETTLE_ORDER` abandonment is different again and deliberately so: it **never**
releases, because money has moved.

### Two workers, one queue

`services/events-ticketing/src/worker.js` drains the outbox on a timer, and more
than one may run. `for update skip locked` is not on its own enough for that:
the row lock lives only as long as the selecting transaction, which commits
*before* any work runs, so a second worker would claim an item the first is
still performing. `drainOutbox` therefore also **leases** what it claims by
pushing `next_attempt_at` forward (`EVENTS_OUTBOX_LEASE_SECONDS`, default 60).
A worker killed mid-item strands nothing — the lease expires and the next drain
picks the item up. Two tests pin both halves. It goes to the attention queue instead.

### Why not points first

Holding points before writing the order traded a liveness problem for a
durability one: a crash in between left a hold in Rewards keyed to an order that
existed nowhere, so nothing could find it to release it. Reserving inventory
first makes every intermediate state discoverable from this database.

---

## 4. Concurrency

Overselling is prevented by **one statement**, not a read followed by a write:

```sql
update ticketing.event_inventory
   set held = held + $q
 where event_id = $e and held + committed + $q <= allocation
```

Zero rows means sold out. There is no window between the check and the write because they
are the same statement, and `inventory_within_allocation` is the backstop if a future path
forgets.

That statement is also the **serialisation point**: every concurrent buyer of one event
queues on that row.

**There is no per-account purchase limit** (decided 16 September 2026, migration 009). The
count that used to run here is gone; the conditional UPDATE is the only bound on quantity.

Measured: ten concurrent buyers racing for a two-ticket allocation produce exactly two
orders and eight `sold_out` refusals, with `held = 2`. Six concurrent 3-ticket requests from
ONE account against an allocation of ten produce exactly three orders (`held = 9`), and the
refused attempts leak nothing.

---

## 5. Idempotency, in two layers

**Layer 1 — request replay.** `ticketing.order_reservation_requests` is keyed on
`(member_ref, idempotency_key)` and stores a SHA-256 fingerprint of the request. The same
key with the same request returns the same order (`HTTP 200`, versus `201` for a new one).
The same key with a *different* request is refused `idempotency_key_reused` rather than
quietly answering a question nobody asked.

**Layer 2 — the business fact.** The points hold is keyed on the **order id**, not on the
caller's retry key. This matters because layer 1 cannot stop the failure that actually
happens: a client times out, generates a *fresh* key, and retries. Layer 1 sees a new key
and a new request; the points hold still refuses to double-encumber, because it is
idempotent on the order.

A checkout page mints one key per render and carries it in the form, so a double-click or a
re-POST returns the order already created, while loading checkout again is a new decision
and gets a new key. You can buy twice; you cannot buy twice by accident.

**Partial success.** The points hold is taken inside the reserving transaction but is an
external call, so a commit failure afterwards would orphan it. The repository compensates
by releasing the hold, and if the compensation itself fails it logs the order and hold
references at `ERROR` for reconciliation rather than swallowing it. Recovery is by
inspecting the order reference, which is exactly what the proposed Rewards contract's
`inspect(orderRef)` is for.

---

## 6. The development Rewards adapter

`src/rewards-adapter.js`, two implementations behind one seam:

- **production** — refuses every call and names the dependency: the five operations are a
  **proposal** (`nojendraola/accqui-mobile` PR #5), and no route, table or migration
  implements them. It does **not** fall back to the development adapter, because a silent
  fallback would let a real member spend points no ledger recorded.
- **development** — requires `NODE_ENV !== "production"` **and**
  `EVENTS_DEV_REWARDS_ADAPTER === "true"`, exactly the string. It cannot be constructed in
  production at all.

**No second mutable points balance.** The stand-in keeps its balances **in memory**, in one
process, and loses them on restart. That is not a gap to be fixed by persisting them —
persisting them is the thing the architecture forbids, and a balance in the ticketing
database would be a second authority whose first act is to disagree with the first.

It implements the *semantics* of the real ledger, including the **encumbered balance**: a
hold is subtracted from what can be spent.

> **Correction.** An earlier revision of this section claimed the live Rewards ledger does
> **not** do this, and cited a measurement. **That claim was wrong and is withdrawn.**
> `006_local_offer_redemptions.sql` in `accqui-mobile` already replaces the 001 definition
> of `member_point_balances` so that `available_points` subtracts pending debits, and an
> existing test pins it. The measurement was taken against a local database built from a
> *subset* of the migration chain, which reproduced a schema superseded five migrations
> earlier. The adapter's behaviour was right; the reason given for it was not.

Because the real view aggregates over **all** ledger entries regardless of event type, an
Events hold encumbers voucher spending and an outstanding voucher hold encumbers Events —
with no second balance and no change to the voucher code path. The adapter therefore models
the real rule, not a proposed one, and swapping it for the live service is
behaviour-preserving.

`GET /v1/me/points` is a **pass-through** so a screen can show a true number instead of a
hard-coded one. It stores nothing and computes nothing. It is deliberately not called
`/v1/points/balance` — that name belongs to the Rewards API, and a look-alike here is how a
second authority starts.

### The third implementation: the real Rewards client

`createHttpRewardsAdapter` calls the Rewards service over HTTP. It is the one that matters,
and it holds no balance, caches nothing, and re-reads after every mutation rather than
predicting the result — the ledger is the authority and the adapter is a client of it.

`resolveRewardsAdapter` now chooses between three, and never implicitly:

| Configuration | Resolves to |
| --- | --- |
| `EVENTS_REWARDS_API_BASE_URL` set | the real client, **in any environment** — a configured URL is an operator's explicit statement |
| development, `EVENTS_DEV_REWARDS_ADAPTER="true"`, no URL | the in-memory stand-in |
| anything else | refuse, and name the dependency |

A configured URL wins even when the development flag is also set. A silent downgrade to
in-memory points would let a member spend points no ledger recorded, which is the failure
the whole seam exists to prevent.

**Authorization is the caller's.** A member credential is passed in and forwarded; this
module never mints one, and refuses to call at all when none is available. The member is
resolved by Rewards from that credential — nothing is sent in a body, and a test asserts the
member reference never appears in a request body.

**A refusal and an outage are different.** A `409` is the ledger speaking and the customer
should read it; a `503`, a `500` or an unreachable host is not. Treating an outage as a
refusal would tell somebody they cannot afford a ticket when in fact nobody asked.

---

## 7. What is real and what is not

| | |
| --- | --- |
| **Real, in PostgreSQL** | events, allocation inventory, orders, per-ticket frozen pricing, reservation state, idempotency records, audit history (no purchase limit — removed by 009) |
| **Real, enforced by the database** | the floor, the points-to-pence rule, immutability of accepted pricing, order and event transitions, the release-needs-no-open-attempt rule, append-only audit |
| **Real, in the Rewards ledger** | points holds, redemptions, reversals and the encumbered balance — when `EVENTS_REWARDS_API_BASE_URL` points at a Rewards service. Verified end to end against a local one: 2,470 → 1,870 on reserve → 2,470 on release |
| **Adapter, when no Rewards service is configured** | the same operations, in memory, discarded on restart |
| **Not implemented at all** | payments (settlement is a staff-only development endpoint recording an outcome the service was *told*, not one it observed), ticket issuance, refunds, scanning, offline admission, email |
| **Not authenticated** | member identity. A header is not authentication; the service marks every such identity `development-unverified` and the production authorizer refuses and names `nojendraola/accqui-mobile` PR #1 |

---

## 8. Rollback

`002` and `003` are additive. Rolling back means **not deploying them**; it does not mean
dropping `ticketing.orders`, which would destroy commitments.

To stop new reservations without touching data: start the service with the **production**
Rewards adapter or without a member authorizer. Both refuse ordering with `503` and leave
every existing order, its frozen pricing and its held inventory intact.

Reverting 002 specifically (restoring the floor freeze) would need a forward migration
replacing `guard_event_transition()`; `pricing_version` should be left in place, because
orders reference the value they were priced against.

---

## 9. Decisions, settled and open

### Settled

| Decision | Position |
| --- | --- |
| **Payment provider** | Accqui's **regular Stripe Payments** account, **not** Stripe Connect. Accqui is the merchant of record; there is no connected-account split to a venue or promoter. Test mode only until separately authorized |
| **Minimum chargeable amount** | Now Stripe's published minimum for the currency rather than a placeholder for an unknown provider. Still a *different* rule from the event floor, and still a different refusal |
| **Zero-cash orders** | **Unavailable.** An order that would cost nothing is refused with `zero_cash_unsupported` |
| **Event cancellation** | The requirement is **established**: staff-controlled cancellation must eventually coordinate cash refunds, points reversals and ticket invalidation, preserving financial history. The workflow is not implemented; what is settled is that it is needed |
| **Unknown payment outcomes** | Holds are **retained until safely reconciled.** An SLA may escalate to a person; it must never automatically release payable inventory or points. Escalation is a notification, not a release |
| **Shared balance** | An active website Events hold reduces points available everywhere, including in the mobile app, because there is one ledger |

### Open

| # | Decision | Blocked on |
| --- | --- | --- |
| 1 | The cancellation workflow itself — refund ordering, partial refunds, ticket invalidation | product owner |
| 2 | The escalation SLA's duration and its owning queue (it escalates; it never releases) | product owner |
| 3 | Whether reversibility of a points redemption expires | product owner |
| 4 | Ticket issuance and delivery — nothing is issued today | product owner |
| 5 | Deployment of the identity bridge, and hosted identity verification in staging | product owner |
| 6 | Cloud SQL instance, region, tier, backups — **chargeable** | product owner |

## 10. Running it yourself

Nothing here provisions anything. It needs a local PostgreSQL 16 and nothing else.

```bash
# 1. A disposable database and the six migrations.
createdb ticketing_demo
cd services/events-ticketing && npm ci
DATABASE_URL="postgresql://localhost/ticketing_demo" node src/migrate.js

# 2. The booking service, with every development seam explicitly switched on.
#    Each flag needs the exact string "true", and none of them can be
#    constructed when NODE_ENV=production.
DATABASE_URL="postgresql://localhost/ticketing_demo" NODE_ENV=development PORT=8100 \
EVENTS_DEV_STAFF_AUTH=true EVENTS_DEV_STAFF_TOKEN=dev-local-staff-token-0123456789 \
EVENTS_DEV_MEMBER_AUTH=true \
EVENTS_DEV_REWARDS_ADAPTER=true EVENTS_DEV_REWARDS_SEED_POINTS=2470 \
EVENTS_DEV_PAYMENTS=true \
npm start

# 3. The service's own tests, against that database.
TEST_DATABASE_URL="postgresql://localhost/ticketing_demo" npm test

# 4. The TalentOS app, reading the catalogue from the service.
#    Without EVENTS_API_BASE_URL the screens fall back to fixtures and say so.
ACCQUI_REWARDS_DESIGN_PREVIEW=true EVENTS_PREVIEW_ENABLED=true \
EVENTS_API_BASE_URL=http://127.0.0.1:8100 \
EVENTS_DEV_MEMBER_REF=dev:preview-customer \
npm run dev
```

Then: create and publish an event through `POST /v1/staff/events` and
`POST /v1/staff/events/{id}/transitions`, open `/app/events`, and book. The confirm button
reads **"Reserve tickets and continue to payment"** when the service is supplying the
catalogue and **"Confirm (sample — no payment)"** when it is not, so the two cases are
never confused. The payment step that follows uses the **development** provider unless a
Stripe key is configured, and says so on the page.

To see the finality rule, age a reservation by hand — there is no code path that can,
which is the point:

```sql
update ticketing.orders
   set reservation_expires_at = now() - interval '2 hours'
 where id = '<order id>';
```

The order stays `RESERVED`, reports `overdue: true`, keeps its tickets held, appears in
`GET /v1/staff/orders/overdue`, and still settles.

## Payment attempts and release since migration 012

`attachPaymentAttempt`, `clearPaymentAttempt` and `release` no longer call Rewards inside a transaction.
A release of an order with points is recorded as a request, and the seat is returned only after Rewards
confirms the points. See [events-points-hold-sync.md](events-points-hold-sync.md).
