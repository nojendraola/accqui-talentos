# Proposal: staff refunds, cancellation and durable recovery (DEFERRED, NOT PLANNED)

Status: **DEFERRED, 16 September 2026 (scope correction by the product owner).** Do not build
any customer or staff refund or cancellation feature, interface, workflow or automation from
this document. Refund and cancellation requests are handled **manually**; customers are told
only: "For refund or cancellation requests, please email ola@accqui.com." No eligibility,
amount or timeline is promised.

This file is kept as a record of analysis only. **Its questions in §7 are not awaiting a
decision and are not blockers.**

Separate from this, and NOT deferred: checkout safety that already exists stays as it is.
That covers failed-payment handling, duplicate prevention, payment reconciliation, and safe
release of unpaid reservations (release only after the provider confirms the payment cannot
succeed, #46).

Nothing in this document exists in code. Today a refund, dispute or event cancellation is at
most **escalated to the staff attention queue**: no ticket is invalidated, no points are
reversed, no order changes state, and no money is returned by Accqui.

## 1. What exists today, and what does not

| Area | Today |
| --- | --- |
| Cancelling an **unpaid** checkout | Implemented (#46): `POST /v1/staff/orders/:id/payment/cancel` cancels through Stripe and verifies; release refuses unless Stripe reports every intent `canceled` |
| Refund of a **paid** order | Not implemented. `release` refuses paid orders |
| Stripe `charge.refunded`, `refund.*` | Escalated with "refund handling … is not implemented" |
| Stripe `charge.dispute.*` | Escalated with "dispute handling is not implemented" |
| Points reversal | The Rewards contract has an order-scoped `reverse` (accqui-mobile PR #7), and the Events adapter has a `reverse` method. **No Events code calls it** |
| Ticket invalidation | Impossible: `tickets.status` CHECK allows only `ACTIVE` |
| Event cancellation | The event can be set `CANCELLED`. Its orders, tickets, cash and points are untouched |
| Refunds made in the Stripe Dashboard | Arrive as `charge.refunded` and are escalated; nothing reconciles them |

## 2. Proposed increment

**Staff-initiated, order-scoped recovery of a PAID order**, in full or by selected tickets, with
cash refunded through Stripe, points reversed through Rewards and tickets invalidated. It is
durable, idempotent and resumable. Event cancellation is the same operation queued per order.
Disputes are recorded and linked, but not auto-resolved (§5).

### 2.1 Data (one forward migration, additive)

- `recovery_operations`: id, order_id, kind (`REFUND` | `EVENT_CANCELLATION`), requested_by (staff ref),
  reason (enum plus text), `expected_order_version`, status, created_at, completed_at, idempotency key
  (unique per staff actor).
- `recovery_operation_lines`: operation_id, order_id, ordinal. The amounts are **copied from the frozen
  `order_lines`** (`payable_pence`, `points_applied`) at preview time; they are never computed from
  anything else. UNIQUE (order_id, ordinal) across non-failed operations, so a ticket is refunded
  at most once.
- `recovery_steps`: operation_id, kind (`INVALIDATE_TICKETS` | `REFUND_CASH` | `REVERSE_POINTS`),
  status, provider_ref (Stripe `re_…`, Rewards reversal id), attempts, last_error, needs_review flag.
- `tickets.status` gains `INVALIDATED` (and later `USED`, for the scanner). Changes go through an
  append-only `ticket_status_events` table; issuances stay immutable.
- `orders.status`: `PAID → PARTIALLY_REFUNDED → REFUNDED` (needs decision 7.6). `REFUNDED` already
  exists and nothing writes it today.
- Outbox kinds: `INVALIDATE_TICKETS`, `REFUND_CASH`, `REVERSE_POINTS`, `RECONCILE_REFUND`.

### 2.2 Flow

```
staff preview ─► exact per-line cash and points from order_lines (nothing written)
staff confirm (expected version, idempotency key)
  └─(tx) operation + lines + steps + first outbox item + audit
INVALIDATE_TICKETS ─(tx) ticket_status_events + status INVALIDATED (see 7.8 re offline scanner)
REFUND_CASH ─► Stripe POST /v1/refunds {payment_intent, amount = Σ payable_pence,
                metadata[operation_id]}, idempotency key events-refund:{operation}:{step}
             ─► result is authoritative only from Stripe: refund.status succeeded | pending |
                failed | canceled | requires_action; refund.* / charge.refunded webhooks matched
                by metadata.operation_id and payment_intent
REVERSE_POINTS ─► Rewards reverse(holdId, refundRef = operation_id, points = Σ points_applied)
COMPLETED ─(tx) order status, audit; seats returned to inventory only if policy 7.5 says so
```

**Ordering rationale (to confirm, 7.9):**
1. Invalidate first, so a refunded ticket stops admitting before money moves.
2. Refund cash second, because it is the step that can fail outside Accqui's control.
3. Reverse points last, because it is internal and retryable.

Each step is at-least-once and idempotent, and a crash resumes from the recorded step.
**Nothing is marked complete from a request's return value alone**: a cash refund is complete
when Stripe reports the refund `succeeded`, whether by webhook or by retrieval.

### 2.3 Failure and uncertainty (durable recovery)

| Situation | Behaviour |
| --- | --- |
| Stripe unreachable or 5xx | Retry with backoff; same idempotency key; the step stays pending |
| Refund `pending` | Wait for `refund.updated`, or retrieve; never re-issue a refund |
| Refund `failed` (e.g. closed card) | Step `NEEDS_REVIEW`; tickets stay invalidated; **no second refund, no alternative payout** without decision 7.7 |
| Rewards unreachable | Points step retries; cash and tickets are unaffected |
| Rewards refuses the reversal (already reversed / not redeemed) | `NEEDS_REVIEW` with the Rewards state attached; no local correction of balances |
| Refund made in the Stripe Dashboard (no `operation_id`) | `RECONCILE_REFUND` creates a `NEEDS_REVIEW` operation linked to the refund; staff adopt it (choosing lines) or mark it external. Nothing is reversed automatically |
| Webhook duplicates or out-of-order delivery | Event id dedupe, plus refund objects are the state source |
| Abandoned step | Attention queue, as today; still no automatic release or payout |

### 2.4 Authorisation and controls

- **Staff authority** depends on ID-01 (the Supabase ↔ Rewards identity bridge). Until then the
  development authorizer only; production refuses.
- Feature flag checked **in the service**, default off, plus a separate kill switch for `REFUND_CASH`
  (ACC-014 style).
- Preview → confirm with `expected_order_version`; the audit records the actor, reason, amounts and
  provider references (never card data).
- Test mode only until separately authorised.

### 2.5 Evidence plan (Stripe test mode, dedicated orders)

- Full refund; partial refund of 1 of 3 tickets (exact frozen amounts, including the odd-penny line).
- Refund with points and without points.
- Refund that fails asynchronously: Stripe test card `4000 0000 0000 5126` succeeds, then its refund fails.
- Duplicate `refund.updated` delivery.
- Stripe outage during refund (fault injection); Rewards outage during reversal (fault injection).
- Worker crash between steps (fault injection).
- Dashboard-initiated refund reconciliation.
- Event cancellation across several orders.
- A dispute created with `pm_card_createDispute` (recorded and linked only).

Real Stripe interactions and synthetic fault injection are reported separately, as in
`LOCAL_STRIPE_HANDOFF.md` §14–15.

## 3. Event cancellation

`EVENT_CANCELLATION` blocks new sales (the event is already `CANCELLED` by transition). It then enqueues:
- one `REFUND` operation per `PAID` order;
- the cancel flow (#46) for every unpaid order with an open payment attempt;
- release for reserved orders.

Progress is visible per order. Very large events are processed in bounded batches.

## 4. Points-only and mixed orders

Zero-cash orders are refused today (`zero_cash_unsupported`), so every paid order has cash. A mixed
order refunds cash **and** reverses points per line. Whether points come back even when the cash
refund fails is decision 7.3.

## 5. Disputes (explicitly narrower)

- `charge.dispute.created` links the dispute to the order and records the reason and due date.
- Tickets are **not** automatically invalidated (decision 7.10).
- Evidence submission stays in the Stripe Dashboard.
- A dispute that closes as `lost` creates a `NEEDS_REVIEW` recovery operation. Stripe has already
  debited the funds, so no refund is issued; staff choose the ticket and points outcome.

## 6. Out of scope

- Customer self-service cancellation.
- Transfers and resale.
- Offline scanner packs (O1/O2/O3).
- Real email provider notifications (capture only).
- Automatic payouts other than a Stripe refund to the original payment method.
- Production enablement.

## 7. Questions recorded for any future revival (NOT requested; not blockers)

1. **Who may refund**, and is there a second approver or an amount threshold?
2. **Eligibility and deadlines.** Until when before the event is a refund allowed? Customer-requested
   refunds versus Accqui-caused ones (cancellation, venue change)?
3. **Points on refund.** Always returned in full? What if the cash refund fails? Do returned points
   keep their original expiry or campaign funding (ACC-006 marketing pool)?
4. **Stripe fees.** Absorbed by Accqui on refunds (Stripe does not return processing fees)?
5. **Refunded seats.** Return to Accqui's allocation for resale, and until when (O1 sales freeze)?
6. **Order states.** Adopt `PARTIALLY_REFUNDED`? Is `REFUNDED` terminal even if points reversal is
   pending?
7. **Failed refund fallback.** Bank transfer, points credit, or manual contact only?
8. **Ticket invalidation after offline pack preparation** (O2). Refunds after packs are issued need the
   scanner policy; until then, refuse, or require a door-stop instruction?
9. **Step order.** Confirm invalidate → cash → points (§2.2), or reverse points before cash?
10. **Disputes.** Invalidate tickets when a dispute opens, only when lost, or never automatically?
11. **Used (admitted) tickets.** Refundable at all?
12. **Customer communication.** What must a refund notice say, and is sending it blocked on a real
    email provider?
13. **Legal review.** UK consumer-law position for leisure-event tickets, the published refund
    terms, and the terms version frozen on the order line.
