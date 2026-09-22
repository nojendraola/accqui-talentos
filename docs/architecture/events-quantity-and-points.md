# Events: booking quantity and the points experience

Status: implemented 16 September 2026 on `claude/events-quantity-points`, stacked on
`claude/events-settlement-roles` → `claude/events-ticketing-v1-tickets`. Development only;
no deployment, merge, live payment or production migration.

## 1. No per-person purchase cap

**Decision (product owner, 16 September 2026):** there is no per-person / per-account ticket
purchase cap. This supersedes the purchase-limit requirement in the original brief. A customer
may buy up to Accqui's remaining allocation. Recorded in `docs/DECISIONS.md`.

Removed consistently, not hidden or replaced by a large number:

| Layer | Before | After |
| --- | --- | --- |
| Schema | `events.max_per_account` (CHECK 1–50), in `published_events` | Column, constraint and view field **dropped** (migration 009) |
| Per-order bounds | `orders.quantity` 1–50; `order_lines.ordinal` and `tickets.ordinal` `smallint` 1–50; `ticket_issuances.ticket_count` `smallint` 1–50 | Bounded by the existing **allocation** bound, 1–1,000,000, widened to `integer`. Keeping 50 would have swapped a per-account cap for a per-order one |
| Reservation | Counted the member's open and paid orders, refused `purchase_limit_reached` | Count removed. The conditional inventory `UPDATE` is the only bound |
| Staff API | `maxPerAccount` required on create, editable | Refused with *"maxPerAccount was removed: there is no per-account purchase limit"*, so an old client cannot believe it configured one |
| Seed script / fixtures / catalogue | `maxPerAccount` set | Removed |
| Customer UI | A row of buttons 1…cap, "Up to N per account" | One labelled number input with − / + buttons, bounded by the remaining allocation, "No per-person limit" |

**Unchanged, and re-tested:** `held + committed + quantity <= allocation` in one conditional
`UPDATE`, the `inventory_within_allocation` CHECK, allocation-lowering protection, and
`sold_out` refusals that leak no inventory. New tests include one account buying 55 then 5 of
an allocation of 60, then being refused the 61st, and six concurrent 3-ticket orders from one
account against 10 tickets (exactly three succeed, `held = 9`).

**Migration 009 changes no financial history.** No order, line, ticket or issuance row is
updated or deleted. Type widening preserves every stored value, and row immutability triggers
do not fire for DDL. The dropped column was event configuration; the append-only audit trail
keeps any past values of it.

**Practical note, not a cap:** one order writes one `order_lines` row per ticket, and issuance
signs one credential per ticket, each in a single transaction. Very large single orders make
those transactions proportionally longer. That is a performance property to watch, not a
purchase rule.

### The quantity control

- `<label for="ev-qty">` plus `<input type="number" min=1 max=remaining step=1 inputmode=numeric>`,
  with "One fewer ticket" / "One more ticket" buttons (44 px targets, disabled at the bounds).
- Typing is held as a draft until it is a valid whole number in range, so "1" on the way to
  "12" is not fought over. Out-of-range input sets `aria-invalid`, shows
  *"Enter a whole number from 1 to N."* in a `role="alert"` referenced by `aria-describedby`,
  and does not change the basket. Leaving the field restores the last valid quantity.
- The remaining allocation is **advisory** (it can be stale); the service decides.
- Identical ticket lines are **grouped** ("Tickets 1–11 · £11.97 + 6 pts each"), so a large
  basket renders one or two rows instead of one per ticket. Per-ticket amounts are unchanged.

## 2. Points: one authority, three explicit modes

`memberPointsBalance()` (`src/lib/events/reservations.ts`) returns exactly one of:

| Mode | When | What screens show |
| --- | --- | --- |
| `sample` | No booking service configured | The invented 2,470, **labelled** "Sample balance" in the panel and "Sample" in the header |
| `live` | Service configured and the read succeeded | The authoritative `confirmed`, `available` and `held` from the Rewards seam |
| `unavailable` | Service configured, read failed or malformed | "Unavailable". No points can be applied (booking without points still works). The header shows "—" |

**A failed read never falls back to the sample figure.** Before this change, every Events page
used `balance?.spendable ?? PREVIEW_AVAILABLE_POINTS`, and the global header hard-coded
"2,470 pts", while booking showed the real 70. Unit tests
(`tests/unit/events-points-balance.test.ts`) pin that error statuses, malformed bodies and
network failures all produce `unavailable`.

**The header** (`RewardsShell`) now takes `availablePoints: number | null`, the same contract
`main` adopted for WEB-01. In the design preview with the Events service connected, it shows
the same authoritative available balance as the booking screens. The signed-in branch on this
stack has no authoritative Rewards read, so it shows "—" rather than a sample figure (`main`'s
WEB-01 view model provides it there). The Rewards wallet and activity pages on this stack still
use their own design-preview figures; `main` has already replaced those, and they are outside
Events.

**`held`** is added to `GET /v1/me/points` as `confirmed − spendable`, derived rather than a
third balance. It covers points encumbered by checkouts in progress, or any other pending debit.

**Available vs. maximum for this order are shown separately.** `maxApplicablePoints()` in
`pricing.ts` is `min(available rounded down to an even number, quantity × (regular − minimum)
× 2)`. It is unit-tested to agree with `quoteTickets()`, which still prices the order. The panel
says whether the maximum is limited by the balance or by the lowest ticket price. **200 points
= £1, deterministic per-ticket rounding and price floors are unchanged.**

**Held points are explained, not hidden:**
- The panel says *"400 of your points are held for checkouts still in progress. They are not
  lost…"*.
- Event and checkout pages list the member's **checkouts in progress** for that event, with
  each order's frozen quantity, total and held points, and a **Resume payment** link.
- The pay page says the order's points are already held for it.

## 3. Resuming an existing order

An order in progress is resumed, never re-quoted:
- **Pay page:** amounts come only from the order row (already the case).
- **Confirmation page:** a real order is drawn **only** from its stored lines and totals. It is
  no longer re-run through the quote, so neither today's balance nor today's event price can
  change what is shown.
- **Checkout and event pages:** show the in-progress order with a resume link, and state that a
  new booking below is a separate order.
- **Stripe resume bug, found and fixed:** `getPaymentIntent` dropped `client_secret`, so a
  reused live intent (reload, second tab, Resume payment) could not mount the Payment Element.
  The panel showed the misleading *"Stripe.js was blocked or is unreachable"*. The simulator had
  the same omission, which is why no test caught it. Both now return the client secret, passed
  only to the order's owner and never stored. The panel's message now distinguishes a missing
  client secret, a missing key and a blocked script. Verified against Stripe test mode: resuming
  order `53b9a917` mounted the Payment Element, and the order still has exactly one
  PaymentIntent.

## 4. The development member's ledger, inspected 16 September 2026 (read-only)

Nothing was reset, released or rewritten.

| | Points |
| --- | --- |
| Confirmed | 470 |
| Held (pending debit) | 400: Events hold for order `53b9a917`, status `held`, payment attempt open (the Stripe test checkout awaiting payment) |
| Available | 70 |

History: 2,470 seeded, minus 1,200 redeemed (order `989f1a6a`), minus 800 redeemed (order
`81a20ec2`), leaves 470 confirmed.

**Drift recorded, not corrected:** orders `989f1a6a` and `81a20ec2` are `PAID` with
`points_hold_status = HELD` in the Events database, while Rewards reports both holds
`redeemed`. They were settled before migration 008 introduced `REDEEMED`. They are completed
orders, so they were not rewritten. Order `989f1a6a` also has `fulfilment_status = PENDING`
with no `ISSUE_TICKETS` item, because it was paid before issuance existed. Reconciling
historical orders like these needs an explicit, audited operator path, which does not exist.

## 5. Evidence

- **Events service:** 250/250 tests on a freshly migrated database (001→009), including the
  restricted-role suite.
- **Website unit tests:** 1,032/1,032, including new `maxApplicablePoints`, line grouping and
  balance-mode tests.
- **`events-journey`:** 42/42 in sample mode, with new stepper, validation, no-limit and
  sample-label tests.
- **Live, connected mode:**
  - Header and panel both show 70 available.
  - The panel shows 400 held, the maximum this order can use (70) and the reason.
  - Both open checkouts are listed with resume links.
  - Quantity − / + / typed 12 / out-of-range 60 behave as designed.
  - Resume mounts the Stripe Payment Element on the original PaymentIntent.
- **Not re-run in this increment:** `events-payment` and `events-tickets`, which need the
  development payment simulator; the live stack is currently configured for Stripe test mode
  with a checkout awaiting payment.
