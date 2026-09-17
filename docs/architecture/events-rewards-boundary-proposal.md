# The Events ↔ Rewards points boundary: findings, and the correction that was made

**Status: implemented in two stacked draft PRs. Nothing is merged, deployed or enabled.**
The owner approved the bounded shared-Rewards-backend scope on 17 September 2026.

| Repository | Branch / PR | What it contains |
| --- | --- | --- |
| accqui-mobile | `claude/events-points-service-auth`, PR #10, based on #7 with current `main` merged in | Rewards migration 016, the generation fence, service-only routes, one shared route module |
| accqui-talentos | `claude/events-points-service-integration`, based on #54 | The Events adapter, sync and settlement changes that speak that contract |

**Dependency order:** accqui-mobile #7 → accqui-mobile #10 → this repository's follow-up. The Events
change cannot work against the old routes and must not ship before the Rewards change.

Refunds, reversals and event cancellation remain OUT OF SCOPE and unbuilt; a refund request is handled
by a person (ola@accqui.com). The broader customer identity integration, the staff role model and the
Identity Platform migration are NOT in this increment.

## 1. Evidence classes

| Class | Meaning |
| --- | --- |
| CODE | Read in the source at the commits named above |
| REWARDS-DB | The real Rewards repository and schema on an isolated PostgreSQL 16 database, as the restricted `accqui_api` login role, one freshly migrated schema per suite |
| REWARDS-HTTP | The real route module over real HTTP, with the production Supabase verifier and internal-invoker claim policy. **Signing keys are local** |
| EVENTS-DB | Events code on `events_points_test` as the restricted `ticketing_api_local` / `ticketing_worker_local` roles |
| LIVE | Events (isolated stack) against the ACTUAL local Rewards service on an isolated database and port |
| STRIPE | Stripe TEST mode, isolated stack, its own `stripe listen`, dedicated test events and orders |
| DEPLOYED | None. Nothing here has run in a hosted environment |

## 2. What was wrong (reproduced before the change)

| # | Finding | Evidence | Impact |
| --- | --- | --- | --- |
| F1 | A late `attach` overwrote a newer payment attempt | accepted, 200 | Rewards named the wrong attempt |
| F2 | A late `clear` removed a LIVE attempt; release was then accepted; the payment that succeeded could not be redeemed | 200, 200, then `hold_released` | Rewards' own "no release while a payment is open" guard defeated |
| F2e | Events' own flow opened that window briefly — detected and corrected, not prevented | Rewards showed no attempt while Events had one and had issued a client secret | A worker crash in that window widened it |
| F3 | **Every mutation was callable with the customer's own session**: self-release mid-payment (order PAID, seats committed, **0 tickets**), redeem without paying, and **reverse the points of an order already paid for** | end to end | Keep the tickets, get the points back |
| F4 | Everything depended on a live customer session | verifier probe | Settlement and recovery failed once the token expired (about an hour) |
| F5 | The API requires an `Idempotency-Key`; the adapter sent none on reserve, redeem or reverse, and the harness's near-copy of the routes did not check | CODE | Against the real API those calls would fail with 400 |
| F6 | Attach and clear wrote no history | CODE | "Which attempt did Rewards believe, and who said so" was unanswerable |
| F7 | A suspension after checkout blocked settlement AND release | REWARDS-DB | Money that had already moved was stranded |

## 3. The correction

**Ordering — a generation fence.** Every attach, clear and release carries the order's
`points_sync_generation`. Rewards stores it as `event_points_holds.source_generation` and:

- **older** → `409 stale_generation`, nothing changes, and the current hold travels back in the body;
- **equal and already satisfied** → replay, with no second history row;
- **equal, asking for something else** → `409 generation_conflict`;
- **newer** → applied and recorded. The counter can never decrease (trigger).

**Why not `expectedPaymentAttemptRef` alone:** it cannot tell "no attempt yet" from "the attempt was
cleared", so a delayed attach could re-open a cancelled payment (now a test); a customer can read the
current value and satisfy the precondition; and a lease in the website's database cannot fence a
request that is already inside Rewards.

**A decision that needs no change still states itself**, so the fence advances. Without this, a newer
decision that matched Rewards' state left the applied generation behind and an older request still in
flight was accepted — reproduced, then closed: a clear naming no attempt confirms that none is open,
and is refused outright while one IS open.

**Terminal states answer before the fence.** A released hold is never revived and never settles; a
redeemed hold is never released.

**Redeem is not fenced** (money moved) but is refused against a released hold, and `settlement_ref` is
write-once, so a different settlement for the same hold is a conflict rather than a silent overwrite.

**Authorization.** Mutations live under `/v1/service/events/points/...` and require a Google OIDC
credential from an exact, named service account; settlement is the worker identity only. Reserve
additionally requires the customer's live, introspected session with a verified email. Members keep
read access to their own holds; their write routes and the reverse route are gone. Two switches, both
default off: `EVENTS_POINTS_SERVICE_ENABLED` and the existing `events` write capability.

**Binding.** Every service mutation names the hold AND its Events order; the binding is immutable.

**Suspension.** Settlement and release take the account-deletion lock barrier without requiring an
active account. New spending still requires one, on this path and the voucher path. Once personal data
is erased, everything is refused.

**Events side.** The adapter sends its own identity (a Cloud Run metadata-server ID token; no key
exists) and the customer's session only on reserve; it names the order, the generation and a stable
idempotency key (`events-order:<order>:g<generation>:<op>`). A `stale_generation` refusal is recognised
as being overtaken, not as a failure. A Rewards generation ahead of ours with no local movement is a
contradiction. Recovery paths — an abandoned order's orphan hold, a hold that arrives after a release —
take their generation from the same counter, so nothing later is refused as outdated.

**Attention cases.** A contradiction, including "this order was paid but Rewards cannot settle its
points", abandons its outbox item on the FIRST failure instead of retrying twelve times, records an
audit row, and withholds the tickets. Transient failures stay retryable.
**Discovery is a QUEUE, not a notification:** `GET /v1/staff/payments/attention` lists escalated
payment events and abandoned items. **No email, alert or page is sent.** Somebody has to open the list.

## 4. Evidence

**Rewards (REWARDS-DB, REWARDS-HTTP)** — `event-points.integration` 64/64,
`event-points-service-routes.integration` 14/14, every other database suite green, `npm test` green,
both type-checks, lint, the staging static and contract gates. CI on `cae760a`: CI, Staging gate and
Container smoke all passed. Eleven safeguard-removal mutations each made their targeted test fail.

**Events (EVENTS-DB)** — the whole service suite 294/294 as the restricted roles, including the new
`points-service-boundary` (6) and `rewards-adapter-service` (9) suites; unit tests 1,032/1,032; lint 0
errors (20 warnings, identical on the base branch); the production build passes with the CI environment
values. No dependency manifest or lockfile changed, so audit results are unchanged.

**LIVE — Events against the actual local Rewards service:**

| Case | Result |
| --- | --- |
| Ordinary checkout | hold taken, attempt attached at generation 1, settled; `points_hold_status` REDEEMED, Rewards `redeemed` with the settlement reference, seat committed |
| The customer's own token on every service mutation | `401 service_authentication_required`, hold untouched |
| The old member mutation and reverse routes | `404` |
| The worker, with no customer session | settles and releases; asking it to spend is refused by the adapter (`customer_session_required`) and by Rewards (`403 service_forbidden`) |
| Late attach and late clear at an old generation | `409 stale_generation`; the newer attempt survives |
| Release while a payment is live | `409 payment_in_flight` |
| An identical retry of an earlier request | replays its stored answer and writes nothing; the hold still shows the newer decision |

**STRIPE (test mode, isolated stack, dedicated orders):**

| Scenario | Result |
| --- | --- |
| Payment succeeds | order PAID, points REDEEMED in the real Rewards ledger, ticket issued |
| Decline, then success on the SAME intent | the attempt stays open, release is refused (`payment_outcome_uncertain`), and the same intent then pays and settles |
| Cancel, then a new attempt | order back to RESERVED with no attempt; a NEW intent pays, settles, ticket issued |
| The webhook never arrives (listener stopped) | the order stays PENDING_PAYMENT — it does not settle itself — and `payment/reconcile` settles it exactly once |
| The same event delivered twice | first `applied`, second `duplicate`; one settlement, one ticket |
| Release with no customer session anywhere | points released at Rewards (generation 3), seat returned |

## 5. Limitations

- **Nothing is deployed, and no hosted identity is proved.** Member tokens and "Google" service tokens
  are signed locally; the claim policy and the route code are production, the keys are not.
- **Rewards trusts the Events service** for payment state — it cannot see Stripe. Removing direct member
  access is what makes that trust meaningful.
- **An idempotent replay can return a body older than the hold's current state**: it is the stored
  answer to that exact request. Events records its own generation and re-inspects, so it never acts on
  that body.
- **No notification exists** for the attention queue.
- **Pre-012 Events orders** are not rewritten (`989f1a6a`, `81a20ec2`).
- **Account closure with an open hold** is not handled beyond refusing operations once personal data is
  erased. It belongs to the Rewards owner.
- **The worker cannot take a hold the inline attempt failed to take**: with no customer session it can
  only find an existing hold or give the seat back (tested). That is deliberate — the alternative is
  spending somebody's points while they are not there.
- Refund, reversal and event-cancellation workflows remain unbuilt.

## 6. Migration order and rollback

1. Merge and deploy the Rewards change with `EVENTS_POINTS_SERVICE_ENABLED=false` (the default).
2. Apply Rewards migration `016_event_points_service_fencing.sql`. Additive: one defaulted column, one
   nullable column, two nullable history columns and a replaced trigger function. No row is rewritten.
3. Name the two Events service accounts and add them to `INTERNAL_ALLOWED_INVOKERS` as well. The deploy
   script refuses to enable the feature without both.
4. Deploy the Events change. It reads `EVENTS_REWARDS_SERVICE_AUDIENCE` (the Cloud Run metadata
   identity) or, in development, `EVENTS_REWARDS_SERVICE_TOKEN`.
5. Enable `EVENTS_POINTS_SERVICE_ENABLED=true` and the `events` write capability together.

**Rollback** needs no schema change: set `EVENTS_POINTS_SERVICE_ENABLED=false`. Every mutation is then
refused with `503`, reads keep working, and Events reports points as unavailable rather than settling
anything. The 016 columns are inert while the feature is off, and the previous Rewards image runs
against the 016 schema because every added column is defaulted or nullable. Roll Events back BEFORE
Rewards: the new Events code cannot use the old routes, and the old Events code cannot use the new ones.

## 7. Identity: what is still needed from ID-01

Not implemented here, and **not agreed**. This work deliberately does not change how a customer is
identified: Rewards still resolves the member from the forwarded Supabase session, exactly as ID-01
built it.

- **A durable member mapping.** Today: `supabase:<uuid>` → `accqui.members.external_auth_subject`.
  After the Identity Platform migration (ACC-016) the same UUID arriving as a Firebase-provider token
  does NOT produce that reference. Which one is authoritative across the cutover, and who rewrites the
  other, is ID-01's decision; Events stores the subject opaquely and will follow it.
- **A verifier contract Events can implement**: the `IdentityVerifier` interface, its rules (pinned
  issuer and audience, ES256, anonymous refused), the live-introspection requirement for mutations, and
  shared token fixtures so both sides test the same vectors.
- **Whether Events re-verifies the session itself** or accepts a Rewards assertion.
- **Staff identity is separate**: no TalentOS `profiles.role` admin gets Events privileges
  automatically, and the Events role model and its bootstrap need agreement before implementation.
