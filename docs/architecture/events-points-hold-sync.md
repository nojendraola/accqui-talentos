# Events: payment attempts, release and the Rewards points hold

Status: development increment, 17 September 2026, branch `claude/events-points-reliability`.
Scope: checkout safety and recovery for existing flows only. **No refund or cancellation feature.**
No deployment, no live payment, no production financial write.

## 1. The three operations as they were (before this increment)

Two systems hold state about one order:

| System | What it holds |
| --- | --- |
| Events database (`ticketing.orders`, `payment_intents`, `event_inventory`, `outbox`, `audit_events`) | Order status, the open payment attempt, inventory held/committed, frozen pricing |
| Rewards ledger (accqui-mobile, order-scoped hold) | The points hold: `HELD` / `REDEEMED` / `RELEASED`, and the hold's `paymentAttemptRef` |

Rewards semantics relied on (accqui-mobile `event-points-repository.ts`, PR #7, and the development adapter):
- **attach** sets `paymentAttemptRef` on a `HELD` hold: repeatable, last writer wins.
- **clear** sets it to null on a `HELD` hold: repeatable, last writer wins.
- **release** of a released hold returns it unchanged, is refused for a redeemed hold (`already_redeemed`), and is refused while an attempt is attached (`payment_in_flight`).
- **redeem** clears the attempt.
- **inspect by order** reports the hold, or `hold_not_found`.
- None of these three accepts a precondition such as "only if the attempt is X".

### `attachPaymentAttempt(orderId, memberRef, paymentAttemptRef)`

| | |
| --- | --- |
| Callers | `PaymentsRepository.createIntent` after the provider intent is recorded; member route `POST /v1/orders/:id/payment-attempt` (development) |
| Local transition | `RESERVED` or `PENDING_PAYMENT` → `PENDING_PAYMENT`, `payment_attempt_ref = ref` |
| External effect | Rewards `attach(holdId, ref)` when the order has a points hold |
| How it ran | ONE transaction: `select … for update`, update, **Rewards call**, audit, commit |

Crash and failure windows:
1. **Rewards is called while the order row is locked.** A slow or hung Rewards call blocks every writer of that order (release, settlement step 1, clear).
2. **Rewards applies the attach, then the local commit fails** (constraint, connection loss, process death). Rewards says an attempt is open; the order does not. Nothing is queued to notice.
3. **Rewards times out after applying.** The transaction rolls back, so the same disagreement as window 2.
4. **In `createIntent`, the provider intent is inserted in one transaction and the attempt is opened in a later one.** A crash between them leaves a live, payable intent on a `RESERVED` order with no attempt, and `release` only checked `payment_attempt_ref`. The reuse path also never re-opened the attempt, so a retry did not repair this.
5. **A second attach with a different reference silently overwrote the first.**

### `clearPaymentAttempt(orderId, memberRef)`

| | |
| --- | --- |
| Callers | Outbox `RELEASE_POINTS_HOLD` (after a `payment_intent.canceled` webhook), `cancelOpenAttempt` (staff, after the provider confirms cancellation), member route `…/payment-attempt/clear` (development) |
| Local transition | `PENDING_PAYMENT` → `RESERVED`, `payment_attempt_ref = null` |
| External effect | Rewards `clear(holdId)` |
| How it ran | ONE transaction with the Rewards call inside, as for attach |

Crash and failure windows:
- **Same shape as attach:** Rewards cleared, local rollback, disagreement; or the lock is held during a slow call.
- **Nothing checked for a live intent locally.** The member route could clear an attempt whose intent could still take money. Declined intents return to `requires_payment_method` and stay payable, so a decline is not terminal. `release` still called the provider first on the API routes, but the order code itself did not refuse.
- **A late clear for an older intent could clear a newer attempt.** It carried no reference.
- **A retry after success answered `no_payment_attempt`** rather than the original result.

### `release(orderId, memberRef, reason)`

| | |
| --- | --- |
| Callers | Member `POST …/release` (`CUSTOMER_CANCELLED`) and staff release, both after `assertCannotSucceed` asks the provider |
| Local transition | `RESERVED` (no attempt) → `RELEASED`, inventory `held -= quantity` |
| External effect | Rewards `release(holdId, reason)` |
| How it ran | ONE transaction: lock the order, return the inventory, set `RELEASED`, **Rewards call**, audit, commit |

Crash and failure windows:
1. **The event inventory row and the order row are locked during the Rewards call.** Every buyer of the event waits on it.
2. **Rewards released the points, then the local commit failed.** The order is still reserved and could be paid with no points hold behind its discount. Settlement would then fail with `hold_released`.
3. **Rewards timed out after releasing.** A retry got `hold_released`, which the old code did not treat as success, so the order was stuck.
4. **The local status was left inconsistent.** A released order kept `points_hold_status = 'HELD'` (the handoff's "HELD locally, released in Rewards" orders).
5. **An order whose points hold was still `PENDING` released without asking Rewards.** If a hold completion was in flight, its hold landed after the release and nothing looked for it again: stranded points.
6. **A retry with a different reason returned success.**

### Also found: the outbox lease was not a fence

`drainOutbox` hides a claimed item by pushing `next_attempt_at` forward. A worker that stalls past that lease is **not** stopped: a second worker can take the item and finish it. The first worker then wrote its own completion or failure over the second's (`update … where id = $1`), and could put a finished item back to `PENDING`.

## 2. Design

### Principles
- **No Rewards request while a local transaction or row lock is open**, anywhere in these paths.
- **Local intent first.** A short transaction records the desired state, bumps a generation and enqueues durable work. The Rewards call follows with no lock held. A short compare-and-set transaction records the result.
- **Converge on desired state; don't replay a command.** The desired Rewards state is derived from the order row:

  | Order | Desired hold |
  | --- | --- |
  | `PENDING_PAYMENT` with ref X | `HELD`, attempt X |
  | `RESERVED` | `HELD`, no attempt |
  | release requested | `RELEASED` |
  | `PAID` | owned by settlement (redeem) |

  Every sync **inspects Rewards first**. A mutation whose response was lost is found already applied and is not repeated; a missing one is applied.
- **Uncertain means wait.** An unreachable Rewards leaves everything held and the item queued. A contradiction (points redeemed or released for an order that is still live, or a recorded hold Rewards does not know) is thrown and never "fixed" by acting. The item eventually lands in the existing attention queue.
- **Seat after points.** A release is recorded as a request. Inventory returns only after Rewards confirms the hold is released, or confirms no hold exists. Release is never allowed while a live or succeeded payment intent exists, checked locally in the transaction and by a database trigger, in addition to the provider check the API routes already make.
- **Payment wins until the release is final.** Settlement of a release-requested order clears the request.
- **Fencing, not trust in leases.**
  - Each claim of an outbox item gets a fresh `lease_token`, and completion or failure updates only if the token still matches.
  - Each desired-state change bumps `points_sync_generation`, and a sync records `points_synced_generation = G` only if the generation is still G.
  - A sync that finds itself superseded enqueues a verification for the newer generation. That catches a write of its own that landed after the newer sync looked.
- **Stable keys.**
  - Outbox dedupe: `points-sync:<order>:<generation>`.
  - Rewards calls carry `idempotency-key: events-order:<order>:g<generation>:<op>`.
  - Rewards' attach, clear and release are state-setting and idempotent by nature; the key is forwarded so retries are traceable and dedupable if Rewards adopts it.
- **Frozen pricing and append-only history are untouched.** No pricing column is written. Audit and payment event rows are only inserted.

### Schema (`db/012_points_hold_sync.sql`)
Numbered 012 because PR #50's branch uses 010 and 011; the migrator applies by name, so gaps are harmless.

**`orders` gains:**
- `points_sync_generation`, `points_synced_generation` (0 ≤ synced ≤ generation);
- `release_requested_reason`, `release_requested_at`: both or neither; only on `RESERVED`; only with no attempt.

**`points_hold_status` gains `RELEASED`:**
- requires a hold reference and a released order;
- one-way, by trigger;
- existing rows are not rewritten.

**Trigger `orders_release_needs_no_live_payment`:** refuses any update to `RELEASED` while a `REQUIRES_PAYMENT`, `PROCESSING` or `SUCCEEDED` intent exists for the order.

**`outbox`:**
- gains `lease_token`;
- `kind` gains `SYNC_POINTS_HOLD`.

**Worker grants:** column-scoped update on the new order columns and `lease_token`.

### Operations after this increment

**`attachPaymentAttempt`, and `createIntent` phase 3:**
- **Local transaction (row lock only):**
  - refuse a requested release, an unpayable status, or a different attempt that is still live;
  - replace an attempt whose intent is recorded `CANCELLED`;
  - a repeat with the same reference is a replay (no generation bump);
  - otherwise set `PENDING_PAYMENT`, bump the generation and enqueue a sync, then audit and commit.
- **In `createIntent`:** the intent row is inserted in the same transaction, which closes window 4. The reuse path re-opens the attempt for a live intent if a crash left it closed.
- **After commit:** an inline sync, best effort.
- **Before handing out a client secret:** `createIntent` requires the Rewards attach to be confirmed; otherwise `503 points_sync_pending`, and a retry reuses the same intent.

**`clearPaymentAttempt({ paymentAttemptRef? })`:**
- **Local transaction:**
  - refuse while any live intent exists (a decline is not terminal);
  - a stale reference (the attempt has moved on) is a no-op;
  - a repeat for a reference whose intent is `CANCELLED` returns the order;
  - otherwise set `RESERVED`, bump the generation, enqueue a sync, audit and commit.
- **Then:** an inline sync, best effort.

**`release(reason)`:**
- **Local transaction:**
  - a replay with the same reason returns the original result; a different reason is `release_reason_conflict`;
  - refuse paid orders, an open attempt, or any live or succeeded intent;
  - an order with no points: release the inventory at once;
  - otherwise record the request, bump the generation and enqueue a sync.
- **The sync:**
  1. inspect;
  2. clear any stale attempt still attached at Rewards, after re-checking locally that no payment is live;
  3. release;
  4. in one locked transaction, re-check everything, return the inventory, set `RELEASED` and `points_hold_status = 'RELEASED'`, clear the request, record the generation, audit;
  5. enqueue a delayed verification that finds and releases any hold which lands after the release (the in-flight `reserve` case, window 5).
- **The response:** `RELEASED` when the sync finished inline, otherwise `RESERVED` with `releaseRequested`. The API answers 202 in that case.

**`syncPointsHold`:** the worker's `SYNC_POINTS_HOLD` item and the inline calls above. Contradictions are thrown, not guessed at.

## 3. Evidence (local, 17 September 2026)

`test/points-hold-sync.test.js` runs as the restricted roles (`ticketing_api_local`, `ticketing_worker_local`)
against an isolated, freshly migrated database (`events_points_test`). Rewards is the development adapter with
fault injection (outage, per-operation gates, lost responses); payments use the development simulator.

| Scenario | Test |
| --- | --- |
| No Rewards request while any API/worker transaction is open, or while the order or inventory row is locked (checked before every Rewards call via `pg_stat_activity` and `lock_timeout`) | "makes no Rewards request…" |
| Slow Rewards blocks neither another buyer of the event nor a writer of the order | "a slow Rewards call…" |
| Rewards outage: attempt durable locally, `503 points_sync_pending`, release refused, retry reuses the same intent | "Rewards outage…" |
| Attach succeeded, response lost: recognised by inspection, not re-sent | "an attach that succeeded…" |
| Crash before local commit (nothing left), after it (durable item converges) | "a crash before the local commit…" |
| Crash after the Rewards call, and inside the recording transaction: converges, effect sent once | "a crash after the Rewards call…" |
| Release through outage and lost response: seat returned only after Rewards confirms, once; retries return the original; different reason conflicts; pricing and lines unchanged; audit rows cannot be updated or deleted | "release returns the seat only after…" |
| Two overlapping recovery runs: released once, one audit, inventory once | "overlapping recovery attempts…" |
| Worker outlives its lease, fails after another worker finished: its failure is fenced out | "a worker that outlives its lease…" |
| Stale write from a superseded run lands after the newer run looked: detected and corrected | "a stale Rewards write…" |
| Payment success versus a pending release: payment wins, points redeemed, release never reaches Rewards | "payment success wins…" |
| Live intent with the attempt column cleared (pre-012 crash window): release refused in code and by trigger; retry repairs the attempt, no second intent; paid order not releasable | "a completed payment cannot be released…" |
| Decline: clear and release refused, Rewards attempt stays | "a decline keeps the attempt open…" |
| Replayed attach/clear/release return the original result; conflicting attempt or reason refused | "retries return the original result…" |
| Concurrent attach, attach, release (API and worker), five rounds: never released with an attempt, inventory never returned twice | "concurrent attaches, clears and releases…" |
| Five concurrent payment starts: one intent | "concurrent payment starts…" |
| A hold that lands after the release looked (live taker, and a taker that died after Rewards accepted) is given back; seat not returned twice | "a points hold that lands…", "a hold whose taker died…" |

**Each safeguard was removed in turn, and the test aimed at it failed:**
1. a Rewards call inside the attach transaction;
2. the lease-token fence;
3. superseded-run verification;
4. seat-after-points;
5. the live-payment trigger;
6. post-release verification;
7. inspect-first comparison;
8. decline-as-terminal on clear;
9. the reuse-path repair;
10. settlement keeping the release request.

The first version of the late-hold test did **not** catch the removal of post-release verification; the "taker died" test was added for it.

**Full service suite on the isolated database:** 280/280, twice. The existing payments, orders, tickets and restricted-role tests are unchanged and pass.

## 4. Remaining limitations

The first two below were CLOSED by the follow-up change (Rewards migration 016, accqui-mobile PR #10,
and the matching Events branch). Full record, evidence, migration order and rollback:
`events-rewards-boundary-proposal.md`.

- ~~**Rewards cannot fence attach or clear.**~~ **CLOSED.** The generation this service already counts
  (`points_sync_generation`) now travels with every attach, clear and release, and Rewards refuses
  anything older than what it has applied — including a request already inside Rewards from a worker
  that has lost its lease, which is precisely what a local lease cannot fence. `expectedPaymentAttemptRef`
  was considered and is NOT sufficient on its own: it cannot tell "no attempt yet" from "the attempt was
  cleared", so a delayed attach could re-open a cancelled payment.
- ~~**Rewards' member-authenticated hold routes can be called directly by the member.**~~ **CLOSED.**
  Every mutation is a service operation under `/v1/service/events/points/...`, authenticated by an exact
  Events service account; only reserve also needs the customer's live session. Reproduced before the
  fix: a customer could clear a live attempt and release their points mid-payment (the order then
  recorded PAID with no tickets issued) and could reverse the points of an order they had already paid
  for.
- **Nothing notifies a person.** Contradictions and exhausted syncs land in the existing attention
  queue, which is a list somebody has to open. A terminal contradiction now lands there on the FIRST
  failure rather than the twelfth.
- **No refund, reversal or event-cancellation workflow.** Excluded by decision; manual via ola@accqui.com.
