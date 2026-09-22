# Events ticketing — Cloud SQL design

Status: **migration 001 written and applied to LOCAL PostgreSQL 16 only.** No Cloud SQL
instance is provisioned, nothing is applied to any hosted database, and no chargeable
infrastructure exists. Later migrations (reservations, orders, payments, tickets,
admissions, outbox, recovery) remain design only.

Implemented in `services/events-ticketing/`:

| Piece | File |
| --- | --- |
| Schema, roles, constraints, triggers, view | `db/001_events_foundation.sql` |
| One-shot migrator | `src/migrate.js` |
| Input validation, transition table | `src/validation.js` |
| Staff authorization seam | `src/authorization.js` |
| Repository: events, allocation, audit | `src/repository.js` |
| HTTP surface | `src/api.js` |
| 47 tests, 36 against real PostgreSQL | `test/events.test.js` |

Run it locally:

```bash
DATABASE_URL=postgresql://ticketing_owner@127.0.0.1:5432/ticketing npm run migrate
TEST_DATABASE_URL=postgresql://ticketing_owner@127.0.0.1:5432/ticketing npm test
```

The database tests SKIP without `TEST_DATABASE_URL` and are reported as skipped, never as
passes.

Owner decision it implements (14 September 2026): GCP is the destination for TalentOS
databases. Events ticketing data lives in **Cloud SQL PostgreSQL**. **No Events table is
created in Supabase**, and no second mutable points balance is created anywhere.

## Where each fact lives, and why

| Fact | Owner | Never |
| --- | --- | --- |
| Events, allocation, reservations, orders, order lines, payments, tickets, admissions, outbox, audit | Cloud SQL `ticketing` schema | Not in Supabase |
| Points balance, holds, redemptions, reversals | Rewards Cloud SQL ledger, via the Rewards API | Never copied into `ticketing` as a balance |
| Account identity | Identity Platform, through the ID-01 bridge | Never a browser-supplied account id |
| Artwork and generated assets | Cloud Storage | Not bytes in the database |
| Signing keys, provider secrets | Secret Manager + service identities | Never in the database, never in a browser |

`ticketing` records **immutable references** to Rewards operations — an operation id and
the amount that operation moved. It never stores "points available". A balance in two
places is two balances, and they will disagree.

## Isolated schema and least privilege

One database, one schema, and roles that can only do their own job:

```
ticketing_owner     owns the schema; runs migrations; used by nothing at runtime
ticketing_api       SELECT/INSERT/UPDATE on operational tables; NO DDL, NO DELETE
                    on orders, payments, tickets or audit
ticketing_worker    the outbox and reconciliation worker: leases outbox rows,
                    writes recovery state; cannot create orders or issue tickets
ticketing_readonly  support and reconciliation reads; no writes at all
```

Rules that fall out of this:

- The application role **cannot DELETE financial history.** Withdrawal, cancellation and
  refund are state transitions and append-only history, never row removal.
- **No browser ever holds a database credential.** The browser talks to TalentOS, which
  talks to Cloud Run, which holds the credential through a service identity. Three hops,
  and the secret lives only in the last one.
- Migrations run as `ticketing_owner` from a one-shot job, never from the serving
  container — the same shape `accqui-mobile` already uses for its Rewards migrator.

## Core tables

Sketch, not final DDL. Column-level review comes with the migration.

```
events                id, status, title, description, artwork_object, venue_*,
                      starts_at, ends_at, timezone, entry_conditions,
                      regular_pence, minimum_pence, allocation,
                      sales_open_at, sales_close_at,   -- max_per_account removed (009)
                      pricing_version, terms_version, created_*, updated_*
event_inventory       event_id PK, allocation, held, committed
                      CHECK (held >= 0 AND committed >= 0
                             AND held + committed <= allocation)
reservations          id, event_id, account_id, quantity, state, expires_at,
                      idempotency_key, request_hash
orders                id, reference, event_id, account_id, state,
                      event_version, pricing_version, terms_version, currency,
                      regular_total_pence, discount_total_pence,
                      cash_total_pence, applied_points,
                      UNIQUE (account_id, idempotency_key)
order_lines           order_id, ordinal, regular_pence, minimum_pence,
                      discount_pence, cash_pence, applied_points,
                      PRIMARY KEY (order_id, ordinal)
points_operations     id, order_id, kind, state, rewards_operation_id, points,
                      UNIQUE (order_id, kind, rewards_operation_id)
payments              id, order_id, state, provider, provider_object_id,
                      amount_pence, currency, UNIQUE (provider, provider_object_id)
tickets               id, order_id, ordinal, reference, state, key_id,
                      UNIQUE (order_id, ordinal)
admissions            id, ticket_id, authority_id, epoch, device_record_id,
                      device_recorded_at, server_received_at,
                      UNIQUE (ticket_id)            -- one admission, ever
webhook_inbox         provider, provider_event_id, received_at, payload_digest,
                      UNIQUE (provider, provider_event_id)
outbox                id, kind, payload, state, attempts, lease_owner,
                      lease_expires_at, next_attempt_at, last_error_class
recovery_operations   id, order_id, reason, stage, ticket_ids,
                      cash_state, points_state, needs_review
audit_events          id, actor_kind, actor_ref, action, resource_ref,
                      outcome, reason, request_id, idempotency_key, safe_payload
```

`event_inventory` is a separate one-row-per-event table rather than counters on `events`
so a reservation locks the counter row and not the whole event record, which an admin may
be editing at the same moment.

## States

Exactly the states in [events-ticketing-v1.md](events-ticketing-v1.md), enforced by CHECK
constraints and a transition guard, not by application convention:

- **Event** `DRAFT → PUBLISHED → SALES_CLOSED`; any of those `→ CANCELLED`.
- **Reservation** `HELD → PAYMENT_PENDING → COMMITTED`; `HELD|PAYMENT_PENDING →
  RELEASE_PENDING → RELEASED`, or `→ RECOVERY_REQUIRED`.
- **Order** `RESERVING → AWAITING_PAYMENT → PAYMENT_PROCESSING → FULFILLING → CONFIRMED`;
  failure `→ RECOVERY_REQUIRED | CANCELLED`; refund `→ REFUND_PENDING → REFUNDED`.
- **Points operation** `REQUESTED → HELD → REDEEMED`; `HELD → RELEASE_PENDING → RELEASED`;
  `REDEEMED → REVERSAL_PENDING → REVERSED`; `UNKNOWN` reconciled by durable id.
- **Payment** `NOT_CREATED → PENDING|ACTION_REQUIRED|PROCESSING → SUCCEEDED|CANCELLED`.
- **Ticket** `ACTIVE → USED | INVALIDATED`, append-only history.

**A timer never frees a payment-capable commitment.** `RELEASE_PENDING` means "we have
asked the provider to cancel and are waiting to be told it cannot settle". Only proven
provider finality moves it to `RELEASED`. This is the single rule most likely to be lost
in implementation, so it is a constraint: `RELEASED` requires a recorded finality proof.

## Transactional inventory

> **Updated 16 September 2026:** there is NO per-account purchase limit (DECISIONS.md,
> migration 009). The conditional UPDATE below is the only bound on quantity.

One SQL transaction, with the event's inventory row as the single lock:

```sql
UPDATE ticketing.event_inventory
   SET held = held + $quantity
 WHERE event_id = $event
   AND held + committed + $quantity <= allocation
RETURNING held, committed;        -- zero rows == sold out, no exception needed
```

- The conditional `UPDATE` is what prevents overselling. A `SELECT` then `UPDATE` has a
  race between the two statements; this has none.
- The `CHECK` on the table is the backstop for any future code path that forgets.
- **No external network call inside this transaction.** Not Stripe, not Rewards. A held
  lock waiting on someone else's HTTP timeout takes the whole event offline.
- Allocation may be raised freely. Lowering it is rejected below outstanding commitments
  (held + committed + unresolved recovery) — never silently truncated.

## Frozen per-ticket pricing

`order_lines` is written once, from the server's own recomputation using
`src/lib/events/pricing.ts`, and never updated. Each line keeps its ordinal, regular,
minimum, discount and cash pence and its applied points.

This exists for refunds. Refunding ticket 2 of 3 returns exactly line 2's `cash_pence` and
`applied_points`. Nothing is recalculated at refund time, because the price, the floor and
the balance may all have changed since — and a refund computed from today's inputs is not
a refund of what was paid. `reconcileQuote()` runs before the insert; a set of lines that
does not sum to the order total is never written.

## Idempotent webhooks

1. Insert into `webhook_inbox` on `UNIQUE (provider, provider_event_id)`. A duplicate
   delivery conflicts and returns 200 immediately, having changed nothing.
2. Verify the signature on the **raw body**, before parsing.
3. Check environment, account and livemode. A test-mode event must never confirm a real
   order, and vice versa.
4. **Re-read the object from the provider.** Webhooks arrive late, out of order and
   duplicated; the payload is a notification, not a source of truth.
5. Apply the business transition under its own guard, so replay is a no-op rather than a
   second commit.

Inbox uniqueness and business-transition guards are deliberately separate: one provider
event can legitimately drive two transitions, and one transition can be reached from two
different events.

## Outbox, recovery and audit

Every external intent is written in the **same transaction** as the state change that
caused it. Nothing is enqueued to a queue the database does not know about, so a crash
between commit and enqueue cannot lose the intent.

Workers lease rows (`lease_owner`, `lease_expires_at`) with bounded retries and a
dead-letter state that is visible rather than silent. A reconciler independently looks for
cash without fulfilment, redemption without cash, stuck releases and counter drift, and
alerts with ids and ages — **never** raw tokens or card data, and it never invents points
to make a discrepancy disappear.

`audit_events` records every privileged action: who, what, which resource, outcome, reason,
request id, idempotency key, and a bounded safe payload. Never a token, never a hash of a
token, never a coordinate.

## Local first — no chargeable infrastructure

The next increment builds and tests this schema against **PostgreSQL in a local container**,
not Cloud SQL. Nothing is provisioned and nothing is billed.

This is not a compromise. The properties worth proving are properties of PostgreSQL:

- the conditional `UPDATE` really does stop two concurrent buyers taking the last ticket;
- the account limit really does aggregate concurrent orders;
- the `CHECK` constraints really do reject an allocation below outstanding commitments;
- migrations apply cleanly, and the role grants really do deny what they should.

Every one of those is testable on a disposable local database, and none of them becomes
more true on a managed instance. `accqui-mobile` already works this way — its integration
tests skip unless `TEST_DATABASE_URL` is set, and its partner-invitation suite proves
idempotency and concurrency against disposable PostgreSQL 16.

**Compatibility rules so the local schema is the Cloud SQL schema**, not a sketch of it:

- Pin the local major version to whatever Cloud SQL will run, and record it.
- Use only core PostgreSQL plus extensions Cloud SQL offers (`pgcrypto`, `uuid-ossp`).
  No `postgres_fdw`, no superuser-only features, no local-only extension.
- Create the same four roles locally and run the tests **as `ticketing_api`**, not as the
  superuser. A test that passes as superuser proves nothing about least privilege.
- One numbered migration file, transactional, applied by a one-shot job — the same shape
  and the same runner that Cloud SQL will use.
- No `search_path` tricks and no reliance on the local database being called anything in
  particular.

What local PostgreSQL will NOT prove, and must not be claimed: IAM database authentication,
private IP and VPC reachability, Cloud SQL Auth Proxy behaviour, backup and PITR, failover,
or connection limits under real concurrency. Those need an instance and are gated behind
your approval.

## What 001 actually enforces, proved against a real database

- `minimum_pence <= regular_pence`, both non-negative and bounded — a floor above the
  price would make the discount cap negative.
- `ends_at > starts_at`; `sales_close_at > sales_open_at` where both are set.
- allocation 0–1,000,000. (`max_per_account` 1–50 existed here and was REMOVED by migration
  009; order quantity, line ordinals and issuance counts are bounded by the same 1,000,000.)
- `held + committed <= allocation`, as a CHECK, so overselling is unrepresentable.
- Allocation may rise freely; **lowering it below outstanding commitments is refused** by a
  trigger with the real reason, not a bare constraint violation.
- `DRAFT → PUBLISHED → SALES_CLOSED`, any → `CANCELLED`, `CANCELLED` terminal — enforced by
  trigger, so a console session during an incident is refused too.
- `minimum_pence` is **frozen once an event leaves DRAFT**: it is what a frozen quote was
  computed against.
- `ticketing.audit_events` is append-only in privilege *and* by trigger: no UPDATE or
  DELETE grant exists, and both are refused even for a role that acquires one.
- Customer discovery reads the `published_events` **view**, which cannot forget its own
  `WHERE status = 'PUBLISHED'`.
- Least privilege verified by `has_table_privilege`: `ticketing_api` cannot DELETE an
  event or touch audit history; `ticketing_readonly` cannot INSERT; `ticketing_worker`
  cannot UPDATE events.

Concurrency is proved, not asserted: ten clients race for two tickets through the
conditional `UPDATE`, and exactly two win.

## What must be decided before a migration is written

1. Stripe test account, webhook endpoint and signing secret.
2. Whether `events` needs an explicit `ends_at` as a required field (offline policy O1
   depends on it; O1 is unapproved).
3. Zero-cash orders — see below.
4. Refund authority and used-ticket policy.
5. *Later, separately:* Cloud SQL instance, region, tier and backup policy —
   **chargeable, needs approval, not part of the next increment.**

## Zero-cash orders and the minimum price

You asked for these explained **separately from payment-provider minimum amounts**, and
that separation is the whole point of this section. There are **three different rules**
here, with three different owners, and the earlier version of this document blurred two of
them together.

### They are three rules, not one

| | Rule | Whose rule | Where it is enforced today |
| --- | --- | --- | --- |
| **1. The event floor** | A ticket never sells below `minimum_pence` | **Accqui's** commercial rule | `orders_floor_respected` CHECK, `line_floor_respected` CHECK, and `assessChargeability` → `below_event_floor` |
| **2. Zero cash** | Whether a ticket may be bought with points alone | **Accqui's, and UNDECIDED** | refused as `zero_cash_unsupported` until you settle it |
| **3. The payment minimum** | The smallest sum a card provider will actually take | **the provider's**, and no provider is chosen | refused as `below_payment_minimum`, against a documented development placeholder |

**A positive price floor is NOT automatically sufficient for payment processing.** An event
priced at 5p with a 5p floor satisfies rule 1 completely and is still unchargeable: no card
acquirer will settle 5p, and the interchange alone exceeds it. Rules 1 and 3 can disagree,
and the code keeps them as two separate refusals with two separate messages so that
"we cannot charge this" is never delivered to a customer as "this is below our minimum
price", which would be false and would send staff to change the wrong setting.

`EVENTS_PAYMENT_MINIMUM_PENCE` defaults to **30p** and is documented in the source as a
**development placeholder, not a claim about any provider**. It exists to keep the two
refusals visibly distinct while the payments decision is open; it is not evidence that 30p
is anybody's real minimum.

### The zero-cash case itself

The floor already prevents zero cash in most cases: a £12 ticket with a £10 floor cannot go
below £10 however many points are offered. Zero cash is only reachable when an event has
`minimum_pence = 0` — a genuinely free-to-Accqui ticket that points may take all the way
down.

**A positive minimum must always be respected. None of the options below changes that, and
none of them touches the floor rule.** They decide only what happens in the one case the
floor itself allows.

| | What happens | Cost |
| --- | --- | --- |
| **A. Allow it, skip the payment leg** | The order goes from points redemption straight to fulfilment. No provider call at all | The saga now has two shapes. Every recovery path needs a "was there cash?" branch, and that branch is where bugs hide |
| **B. Forbid a 100 % discount** | Cap the discount so a chargeable amount is always collected | Simple and uniform — but it means telling a customer their points *cannot* pay for a free-priced ticket, which is hard to explain honestly. It also imports rule 3 into rule 1, which is exactly the confusion this section exists to prevent |
| **C. Forbid `minimum_pence = 0` at publish** | An event must have a positive floor. Zero cash becomes unrepresentable | Simplest — but note it does **not** solve rule 3: a positive floor below the provider minimum is still unchargeable, so `below_payment_minimum` stays necessary either way |

**Recommendation: C now, A later if you want points-only tickets.** C removes the case with
a validation rule, so no payment policy has to be invented under time pressure. If
points-only tickets become a product decision, A is the honest implementation and deserves
its own increment with its own recovery tests. **B is the one to avoid** — collecting 30p
purely so the payment code path stays uniform is charging a customer for our convenience.

### What is implemented while this is undecided

Nothing is guessed. **Zero cash is explicitly unavailable in development**: an order that
would cost nothing is refused with `zero_cash_unsupported` and a message that says the
policy is unsettled. It is not silently allowed, not silently rounded up to a penny, and
not quietly turned into option B. Whichever option you choose, it becomes a rule enforced
at event publish, not improvised inside checkout.

## Rollback

Schema rollback is forward repair, never destructive. Orders, payments, tickets and audit
are not dropped to undo a release. Feature gates stop new bookings and new scanner
preparation; webhook, reconciliation, refund and delivery workers keep running for
commitments that already exist. Turning off the workers is not a rollback, it is an outage
with someone's money inside it.
