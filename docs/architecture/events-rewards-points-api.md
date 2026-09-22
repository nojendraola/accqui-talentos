# Order-scoped Rewards points API — proposed contract

Status: **FINALISED as a proposal, 15 September 2026.** The five operations, their
idempotency, concurrency and late-payment rules are settled on the Events side and will not
drift further without a documented reason. No code in `accqui-mobile` has been changed and
none is authorized by this document. It now needs the Rewards owner to accept, amend or
reject it — that decision is the gate on Events increment 4.

**No second mutable points balance is created by any of this.** Events stores a durable
operation id and the amount that operation moved, and nothing else. The Rewards Cloud SQL
ledger stays the only place a balance exists.

**Owner: `accqui-mobile`.** The Rewards service and its Cloud SQL ledger are the sole
authority for points. Events never writes a ledger entry, never caches a balance, and
never computes what somebody has.

## Why a new contract is needed

Verified 14 September 2026 across `accqui-mobile` `main` (`881c00b`) and all four open
pull requests — `ola/supabase-rewards-identity` (`b9db817`, #1),
`ola/supabase-partner-read-bridge` (`34e7f98`, #2),
`ola/partner-invitation-activation` (`297b5e4`, #3),
`ola/partner-invitation-admin` (`91d381a`, #4). The complete path list in
`backend/contracts/openapi.yaml` at the tip contains **no order-scoped points operation.**

What does exist is a reservation bound to an offer: `POST /v1/redemptions`
(`operationId: reserveLocalOffer`, "Reserve points for one local offer"), with states
`reserved | revealed | redeemed | released | expired`, a `reservationExpiresAt`, and a
plaintext one-use voucher code revealed by `POST /v1/redemptions/{id}/reveal` and consumed
by a merchant through `POST /v1/partner/redemptions/validate`.

### Events must not reuse the voucher mechanism

They are different transactions and conflating them would be a real defect:

| | Local offer voucher | Events order hold |
| --- | --- | --- |
| Bound to | an `offerId` in the Rewards catalogue | an Events `orderId` in another database |
| Produces | a one-use code shown to a shop | nothing a human ever sees |
| Redeemed by | a merchant validating the code | Accqui, after Stripe confirms payment |
| Settled against | merchant funding | Accqui's own ticket allocation |
| Expiry | `POST /v1/internal/redemptions/expire` on a schedule | must **not** expire while payment can still complete |

The scheduler-driven expiry is correct for vouchers and is **not** an Events conflict,
because Events will not use that endpoint or that table. It matters only as a warning: if
an order hold were implemented by extending the voucher reservation, it would inherit a
timer that is allowed to release points underneath a payment that is still in flight. A
separate operation kind is the simplest way to make that impossible.

## The five operations

All under the existing `/v1` surface, all requiring `Idempotency-Key`, all returning a
durable `operationId`.

### 1. Reserve

```
POST /v1/points/order-holds
{ "orderRef": "<opaque Events order id>", "points": 1200, "expectedExpiry": "…" }
→ 201 { operationId, state: "held", points, orderRef, memberRef, expiresAt|null }
```

- `points` must be **even** (2 points = 1 penny). An odd request is rejected, never
  rounded — Events has already floored it and an odd number means a caller bug.
- Insufficient balance returns **409 `insufficient_points`** with the amount that *could*
  have been held, so Events can re-quote rather than guess.
- `UNIQUE (memberRef, orderRef, kind)` in the ledger: a second reserve for the same order
  returns the **existing** operation, never a second hold.

### 2. Inspect

```
GET /v1/points/order-holds?orderRef=…        (or /{operationId})
→ 200 { operationId, state, points, orderRef, memberRef, history[] }
```

**This is the operation that makes the whole design safe.** When a reserve call times out,
Events does not know whether points were held. It must never retry blindly into a second
hold. It calls inspect with the same `orderRef` and learns the truth. Inspect must
therefore be cheap, always available, and never itself mutate anything.

### 3. Redeem

```
POST /v1/points/order-holds/{operationId}/redeem
→ 200 { operationId, state: "redeemed", points, ledgerEntryId }
```

Only from `held`. Idempotent: replay returns the same `ledgerEntryId`. Called **only after
Accqui has independently verified the cash payment** — never on a browser redirect.

### 4. Release

```
POST /v1/points/order-holds/{operationId}/release
{ "reason": "payment_cancelled" }
→ 200 { operationId, state: "released", points }
```

Only from `held`; from `redeemed` it is a 409 pointing at reverse. Releasing an already
released hold is a no-op.

**Release is caller-driven only.** The service must not expire an order hold on a timer.
If Rewards requires a backstop, it must be far longer than any payment can remain
completable, and expiry must be reported to Events as an event rather than assumed —
otherwise a customer's points vanish while their bank is still deciding.

### 5. Reverse

```
POST /v1/points/order-holds/{operationId}/reverse
{ "points": 400, "reason": "refund", "refundRef": "<Events recovery operation id>" }
→ 200 { operationId, state: "reversed"|"partially_reversed", pointsReversed, ledgerEntryId }
```

Partial reversal is required: a customer may refund one ticket of three. `points` must
equal the sum of the **frozen `applied_points`** on the refunded lines. The service
rejects a total exceeding what was redeemed. `UNIQUE (operationId, refundRef)` makes a
replayed refund a no-op rather than a second credit.

## Cross-cutting requirements

**Authorization.** Events calls as a service identity, not as the member. It must present
both its own identity and a verified assertion of which account it is acting for; the
service re-derives the member from that assertion and never from a field in the body.
A compromised Events service must not be able to spend an arbitrary member's points.

**Stable identifiers.** `memberRef` is the namespaced subject from the ID-01 bridge —
`supabase:<uuid>` for web accounts, the bare Firebase subject for existing mobile ones
(`memberSubjectRef()` in `backend/src/runtime/auth.ts` on `ola/supabase-rewards-identity`).
Events must never construct this itself and must never link accounts by email.
`orderRef` is opaque to Rewards: a key, not something it parses.

**Concurrency.** Ledger rows for a member are locked in a fixed order. Two reserves for
different orders by the same member must both succeed or one must fail cleanly on
balance — never interleave into a negative balance.

**The late-payment rule.** This is the requirement the owner called out, and it is the
hardest one:

> A timeout must not release points or inventory while payment can still complete without
> a defined late-payment recovery path.

Concretely:

1. Events never releases on a timer. It asks Stripe to cancel, and waits for **proven
   finality**.
2. While the payment is `processing` or unknown, the hold stays held and the inventory
   stays held. A customer waiting on their bank keeps their seat.
3. If a payment succeeds *after* Events released — a genuine race — recovery is
   **mandatory and explicit**: refund the cash and reverse or release the points. Events
   never quietly oversells to honour it, and never keeps money for a ticket it cannot
   issue.
4. Every unknown outcome is resolved by **inspect**, never by a retry that might double.

## Coordinated implementation proposal for `accqui-mobile`

**No file in `accqui-mobile` has been changed, and none will be without your authorization.**
This is the plan to hand its owner.

Where the work lands, following the patterns already in that repository:

| Piece | File | Pattern it follows |
| --- | --- | --- |
| Routes | `backend/src/api.ts` | The existing `/v1/redemptions` block: `authenticate` → `withIdempotency` → repository call |
| Ledger operations | `backend/src/redemptions/` (new sibling module, e.g. `order-holds/`) | `RedemptionRepository`, but **a separate module** so voucher semantics cannot leak in |
| Contract | `backend/contracts/openapi.yaml` | The five paths above, with the existing `IdempotencyKey` parameter and error responses |
| Migration | `backend/db/` | One numbered file, applied by the existing one-shot migrator |
| Tests | `backend/src/__tests__/` | `partner-invitation-admin-contract.test.ts` is the model: unit tests with a fake client, plus a real-PostgreSQL suite that skips unless `TEST_DATABASE_URL` is set |

Suggested order, each step reviewable on its own:

1. **Contract first.** `openapi.yaml` plus types, no implementation. Cheap to argue about,
   and it settles the shape before anyone writes SQL.
2. **Migration and repository**, with the real-PostgreSQL tests: concurrent reserves for
   one member, insufficient points, idempotent replay, partial reversal, and a reserve that
   must NOT expire on a timer.
3. **Routes**, behind a default-off feature gate in the style of
   `SUPABASE_PARTNER_PROVISIONING_ENABLED` — that repository already gates every new
   capability off by default, and this should be no exception.
4. **A development adapter on the Events side** that simulates the five calls from fixtures
   and fails closed in any hosted environment, so Events increments can proceed in parallel
   without inventing a production endpoint.

Two boundaries that must hold whoever writes it:

- **No second points balance.** These operations write the existing ledger. Events stores
  only an operation id and an amount.
- **Voucher and order holds stay separate** — separate module, separate table or an
  explicit `kind` discriminator, and no shared expiry job. The voucher timer must not be
  able to reach an order hold.

## The next coordinated increment, concretely

One reviewable pull request in `accqui-mobile`, contract only, no implementation:

1. Add the five paths to `backend/contracts/openapi.yaml` with the request and response
   schemas above, the existing `IdempotencyKey` parameter and the existing error responses.
2. Add the TypeScript types beside them.
3. Add a contract test in the shape of `backend/src/__tests__/partner-invitation-admin-contract.test.ts`
   that asserts the paths exist and are gated off by default.

That PR settles the shape without anyone writing SQL, and it is cheap to argue about. The
migration, repository and routes follow as separate increments, each behind a default-off
gate in the style of `SUPABASE_PARTNER_PROVISIONING_ENABLED`.

**Events cannot start its inventory-and-orders increment until step 1 is agreed**, because
an order that reserves inventory without a matching points hold is an order that can take
a customer's seat and then fail to price it.

## Open decisions for the Rewards owner

1. **Do you accept a second reservation kind**, or would you rather generalise the
   existing one with an explicit `kind` discriminator and a no-timer branch? Either works
   for Events; the second is less code and more risk of the voucher timer leaking in.
2. **Hold lifetime.** Events needs "no independent expiry". If that is unacceptable, name
   the maximum lifetime and Events will refuse to start a payment it cannot finish inside
   it.
3. **Service-to-service authorization** shape, and how the member assertion is carried.
4. **Partial reversal** — confirm the ledger supports it, or Events must reverse the whole
   redemption and re-redeem the remainder, which is uglier and briefly wrong.
5. Which repository and which person builds it, and in what order relative to Events
   increments 3 and 4.

Until 1–4 are answered, Events cannot implement inventory and orders. A development
adapter may simulate these five calls in isolated fixtures, and must fail closed in any
hosted environment.
