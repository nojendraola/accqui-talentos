# Events ↔ Rewards points boundary: findings and PROPOSAL (17 September 2026)

**Status: PROPOSAL ONLY. Nothing here is approved or implemented.** accqui-mobile was read, not changed.
ID-01 has not agreed any of the identity parts. Refunds/cancellations stay out of scope (manual via ola@accqui.com).

Code inspected:
- **Rewards:** accqui-mobile PR #7 `claude/events-points-operations` at `421e7f5` (draft, unmerged, CI green, **3 commits
  behind main**, missing #8 `GRANT UPDATE (id) ON accqui.ledger_entries` and #9).
  - Files: `backend/src/events/event-points-repository.ts`, `backend/src/api.ts` (Events routes),
    `backend/db/migrations/015_event_points_holds.sql`, `backend/db/grants.sql`, `backend/dev/events-points-dev-server.ts`,
    `backend/src/runtime/{auth,internal-auth,http-idempotency,member-mutation-guard}.ts`.
- **Events:** PR #54 at `d48c375`.
- **Deployment:** PR #7 routes appear in no staging record and the mobile client has no reference to them, so there is
  **no deployed behaviour** to describe.

## 1. Evidence classes

| Class | Meaning |
| --- | --- |
| CODE | Read in the source at the commits above |
| LOCAL-R | Reproduced against the real Rewards `EventPointsRepository` + schema (migrations 001–015) through a second, isolated dev harness (port 8299, database `rewards_race_repro`), as the **database owner**. The harness is not `api.ts`: it enforces no Idempotency-Key, stubs session introspection and does not run the restricted `accqui_api` role |
| LOCAL-E2E | Events PR #54 code on `events_points_test` as the restricted API/worker roles, calling the same isolated Rewards harness through `createHttpRewardsAdapter`; payment provider is the development simulator (not Stripe) |
| DEPLOYED | None exists |

Scripts and raw output: session scratchpad `rewards-repro/` (`repro-rewards.mjs`, `repro-events.mjs`, `repro-events-b2.mjs`,
`repro-suspended.mjs`, `expired-session.ts`). The running stacks (8100/3000/8200 and 8110/3100) were not touched.

## 2. Findings

| # | Finding | Evidence | Practical impact |
| --- | --- | --- | --- |
| F1 | **A late attach overwrites a newer attempt.** `attachPaymentAttempt` sets `payment_attempt_ref` with no precondition | CODE; LOCAL-R A1: attach A, attach B, late attach A → 200, hold shows A | Rewards names the wrong attempt. Blocks release (safe direction); Events PR #54 detects and re-attaches |
| F2 | **A late clear removes a newer live attempt, and Rewards then accepts release.** `clearPaymentAttempt` takes no attempt ref | CODE; LOCAL-R A2: attach A, attach B, late clear → null, release 200, redeem for B → 409 `hold_released` | Rewards' own "no release while a payment is open" guard is defeated |
| F2e | Events' own flow opens that window | LOCAL-E2E B2: cancel of intent A queued a clear; intent B attached and **client secret issued**; the late clear then landed → Rewards attempt `null` while Events was `PENDING_PAYMENT` with B. Same worker run re-attached B within milliseconds | PR #54 **detects and corrects**; it does **not prevent**. A worker crash right after the late clear stretches the window until the next sync item |
| F3 | **Every hold write is callable with the member's own session.** reserve, attach, clear, redeem, release, reverse: `authenticate` + `requireSupabaseWriteCapability('events')` + `requireVerifiedMemberMutation`. Nothing identifies the Events service; Rewards cannot see payment state | CODE (api.ts) | See F3a–F3c |
| F3a | Member clears a live attempt and releases during payment | LOCAL-R A3; LOCAL-E2E B1: member DELETE attempt 200, release 200, Stripe-simulated success → Events order **PAID, seats committed, 0 tickets**, `SETTLE_ORDER` retrying on `hold_released` (6 passes in the run, still PENDING) | Customer pays cash, gets back the 800 points **and** no tickets until a person intervenes. Fulfilment undermined |
| F3b | Member redeems without paying | LOCAL-R A4: redeem 200; Events release later → 409 `already_redeemed` | Seats stuck held; attention item; self-harm |
| F3c | **Member reverses a paid order's points** | LOCAL-R A5: after the order was paid, reverse 800 → 200; available 7,600 → 8,400; hold still `redeemed` | **Financial exploit:** keep the tickets, recover the points |
| F4 | Background work cannot rely on the member session | CODE: Events HTTP adapter sends one static `EVENTS_REWARDS_MEMBER_TOKEN`; the verifier (probe with the real `createSupabaseIdentityVerifier`): expired token → refused (`"exp" claim timestamp check failed`); unexpired but signed out → mutation refused (`Supabase session is not active`) | Settlement, release and recovery after the customer's access token expires (≈1 h default) or sign-out would fail. The main-stack harness token already expired on 17 Sep |
| F5 | **Contract mismatch hidden by the harness:** `api.ts` requires `Idempotency-Key` on reserve, redeem, release and reverse. Events' adapter sends one only for attach, clear and release (per-call key); reserve, redeem and reverse send none | CODE | Against the real API, Events reserve and redeem would get 400 `idempotency_key_required`. Not caught locally because the harness ignores the header |
| F6 | Attach/clear write **no** hold event or audit row; the per-member `withIdempotency` store is not used for them | CODE | No history of which attempt Rewards believed at which time |
| F7 | `lockActiveMember` refuses every hold operation for a suspended/closed member | CODE; LOCAL-R: suspended member → redeem after payment refused, release of unpaid order refused (harness 500; `api.ts` maps to `account_unavailable`) | A paid order cannot settle and an unpaid hold cannot be returned while an account is suspended. PR #7 account-closure code does not mention event holds |
| F8 | Voucher compatibility | CODE | Holds are pending negative ledger rows. `member_point_balances.available_points` subtracts them, `lockActiveMember` serialises voucher and Events writes, and the voucher expiry sweeper cannot see `event_points_holds`. **Stuck holds (F3b, F4, F7) reduce voucher spending indefinitely.** Nothing below changes voucher tables or code |

**What PR #54 does and does not resolve.**
- **Resolved:** within Events, no Rewards call runs inside a transaction; local release is gated by local payment state and a
  trigger; lost responses and stale writes are **detected and corrected**.
- **Not resolved:** cross-service ordering (F1, F2, F2e), direct member access (F3), session dependence (F4) and the
  idempotency-header mismatch (F5).

## 3. Is `expectedPaymentAttemptRef` enough? No.

- **Stale clear (F2):** a precondition "clear only if the current attempt is A" refuses it. ✔
- **Stale attach resurrection (ABA):**
  1. attach(A, expected null) is delayed;
  2. clear(A) lands first and finds null, which counts as already cleared;
  3. the delayed attach then lands, sees null as expected, and re-opens a cancelled attempt.
  A value precondition cannot tell "null before A" from "null after A". The effect only blocks release, so it is safe but
  stalls, and it is still a stale write accepted.
- **A local lease is no fence.** Events' `lease_token` fences Events rows only. A request already inside Rewards from a
  worker whose lease expired is unaffected. The fence has to be checked **at Rewards**.
- **Member access (F3):** a member can read the current ref and send a matching precondition, so preconditions do nothing
  against F3a–F3c. Only **service authorization** closes F3.

**Recommended ordering mechanism: a monotonic generation fence, checked by Rewards.** Events already owns
`orders.points_sync_generation`, bumped on every attach, clear and release request (migration 012).

## 4. Proposed Rewards change (accqui-mobile, for approval)

Rebase PR #7 onto main first (#8's ledger row-lock grant is required under `accqui_api`). Then add the following.

**`backend/db/migrations/016_event_points_service_fencing.sql`** — a new file, because 015 is already applied to local
`accqui_rewards_dev` and the runner refuses changed checksums:
- `event_points_holds.source_generation integer not null default 0 check (source_generation >= 0)`;
- extend `enforce_event_points_hold_transition()` so `source_generation` can never decrease;
- `event_points_hold_events` gains `source_generation integer` and `payment_attempt_ref text` (nullable), so same-status
  attach and clear events are recorded (`from_status = to_status = 'held'`, reasons `payment_attempt_attached` and
  `payment_attempt_cleared`);
- no new grants (`accqui_api` already has UPDATE on holds and INSERT on events).

**`backend/src/events/event-points-repository.ts`** — the member is derived from the hold row; callers never name one.

| Op | Input | Rule |
| --- | --- | --- |
| attach | `holdId`, `paymentAttemptRef`, `sourceGeneration` | gen < stored → 409 `stale_generation` + current view (not applied). Gen = stored and state already equal → 200 replay; else 409 `generation_conflict`. Gen > stored → hold must be `held`; set ref and generation; event row |
| clear | `holdId`, `paymentAttemptRef` (the attempt being closed), `sourceGeneration` | Same fence. Applies only if current ref equals the named one or is already null; otherwise 409 `payment_attempt_mismatch` |
| release | `holdId`, `reason`, `sourceGeneration` | Same fence. Existing rules unchanged: attempt must be null, `released` → replay, `redeemed` → refuse |
| redeem | `holdId`, `settlementRef` (required) | **Not generation-fenced:** money moved, so settlement wins over any attempt state. Refuses `released`. Idempotent, and a replay with a different `settlementRef` → 409 |
| reserve | member session + `orderRef`, `points` | Unchanged (`order_ref` unique); stores generation 0 |
| inspect | `orderRef` or `holdId` | Adds `sourceGeneration` |
| reverse | — | **No route in this scope** (refunds excluded). Repository method and tests stay |

- **Member status (F7, needs a Rewards decision):** the service redeem and release lock the member row without the
  `status = 'active'` filter, so suspension cannot strand a paid order or a hold. Reserve still requires an active member.
  Closure and erasure sweeping of open holds is a separate question for the Rewards owner.

**`backend/src/events/event-points-routes.ts`** (new): one route module mounted by **both** `api.ts` and the dev harness,
which removes harness drift (F5 went unnoticed because of it).
- `POST /v1/service/events/points/holds` (reserve): service principal **and** a live member session in
  `X-Accqui-Member-Authorization`, checked with the existing mutation verifier (introspection, verified email).
- `GET /v1/service/events/points/holds?orderRef=` and `/:holdId`: service principal.
- `POST /v1/service/events/points/holds/:holdId/payment-attempt`, `…/payment-attempt/clear`, `…/release`, `…/redeem`:
  service principal only.
- **Member routes:** keep `GET /v1/events/points/holds` read-only for the member's own holds. **Remove** member POST and
  DELETE for attach, clear, redeem, release and reverse. They are undeployed, so nothing breaks.
- **Idempotency:** business idempotency (order, generation, settlementRef) is authoritative. `Idempotency-Key` is optional
  on service routes, which removes F5.
- **Service authentication:** reuse `runtime.internalInvoker` (Google OIDC: issuer, audience = Rewards API URL, verified
  email) and `requireInternalInvoker(request, response, expectedCaller)`, following the existing `internalCallers.scheduler`
  precedent.
  - New `internalCallers.eventsApi` and `internalCallers.eventsWorker` (two service-account emails) in
    `backend/src/runtime/config.ts`.
  - New kill switch `EVENTS_POINTS_SERVICE_ENABLED`, default false.
  - No service-account keys: Cloud Run metadata-server ID tokens only, consistent with the org policy.

**Per-operation permission:**

| Operation | events-api SA | events-worker SA | Member session |
| --- | --- | --- | --- |
| reserve | ✔ (with member session) | ✗ | required, live |
| inspect | ✔ | ✔ | own holds via member GET |
| attach | ✔ | ✔ | ✗ |
| clear | ✔ | ✔ | ✗ |
| release | ✔ | ✔ | ✗ |
| redeem | ✗ | ✔ | ✗ |

Rewards still cannot verify payment state; it trusts the **authenticated Events service** for that assertion. Removing
direct member access is what makes that trust meaningful, and hold events record every assertion with generation and caller.

- **Contract and tests:** `backend/contracts/openapi.yaml` and `event-points-contract.test.ts` (route parity). The harness
  gets an injected local service-token verifier, the same technique as its local JWKS. It must say it proves nothing about
  Google tokens.

## 5. Proposed Events change (accqui-talentos, new branch stacked on #54, after the Rewards change)

- **`src/rewards-adapter.js`:**
  - service credential provider: in Cloud Run, a metadata-server ID token with audience = Rewards URL; locally, the
    harness service token;
  - member token only on reserve;
  - send `sourceGeneration`, and the attempt ref on clear;
  - map `stale_generation` to a superseded result, not an error.
- **`src/orders.js` `syncPointsHold` / `#recordSynced`:** record synced only when Rewards' `sourceGeneration` ≥ the
  generation being recorded. The late-write check then relies on Rewards' fence rather than on comparing values.
- **`src/payments.js` settlement:** `hold_released` at redeem becomes an immediate contradiction escalation (one attention
  item, no blind retries). Tickets are not issued automatically; a person decides.

## 6. Identity (refined; needs user + ID-01 agreement; separate increment after §4–5)

ID-01 facts used:
- Rewards verifies Supabase ES256 tokens (pinned issuer and audience, anonymous refused, mutation introspection) and maps
  `supabase:<uuid>` to `accqui.members.external_auth_subject` via `ensureMember`.
- The web gateway forwards the Supabase access token after `getClaims()`.
- ACC-016: Supabase Auth → Identity Platform, importing the Supabase UUID as UID.
- **Open decision:** "Final Supabase-to-Rewards identity assertion mechanism".

1. **Customer session → Rewards member:**
   - the website server route verifies the session (the existing gateway pattern) and forwards the access token to the
     Events API;
   - the Events API verifies it with the **same `IdentityVerifier` interface and rules** as Rewards' Supabase verifier,
     implemented in Events and tested against shared ES256 vectors (no new identity system, no shared package until ID-01
     defines one); checkout mutations also use live introspection and verified email;
   - Events `member_ref` = the ID-01 subject ref, stored opaquely;
   - the Rewards member is resolved **by Rewards** from the forwarded token at reserve, and Events never names a member to
     Rewards afterwards (holds are bound at reserve);
   - **cutover risk:** after the Identity Platform migration, `memberSubjectRef` for a Firebase-provider token of the same
     UUID is not `supabase:<uuid>`. That mapping is ID-01's decision; Events must follow it.
2. **Webhooks, workers, API → Rewards:** each uses its own Cloud Run service identity (§4). Stripe webhooks are
   authenticated by Stripe signature only. No step after reserve needs a customer session; an expired session only blocks
   *new* checkouts (401, sign in again).
3. **Operation scope:** see the permission table in §4. Events-side restricted DB roles are unchanged.
4. **Staff and scanner operators:**
   - **No automatic Events privilege for TalentOS `profiles.role` admin or super_admin.**
   - New Events-owned `events_staff_roles` (subject ref, role `EVENTS_ADMIN` | `EVENTS_MANAGER` | `EVENTS_SUPPORT`, granted
     by, revoked at), checked live per request. `EVENTS_SUPPORT` is read-only: no refunds, which stay manual.
   - First `EVENTS_ADMIN` bootstrap: one audited command run by a verified TalentOS `super_admin`, never automatic.
   - Per-event grants: the existing `event_staff_grants` (`EVENT_MANAGER`, `SCANNER_OPERATOR`) keyed by the same verified
     subject ref, granted only by `EVENTS_ADMIN` or `EVENTS_MANAGER`.
   - Scanner devices keep their own enrolled credentials. The existing handover rules are unchanged (one active offline
     device, no remote takeover).

## 7. Tests to add

**Rewards (accqui-mobile, real PostgreSQL as `accqui_api`):**
- **Generation fence:** every late-arrival permutation of attach, clear and release (including the F1, F2 and ABA
  sequences) is refused with 409 and nothing changes. Equal-generation replay → 200 with one event row. A conflicting equal
  generation → 409. A direct UPDATE lowering the generation → trigger error.
- **Lost responses:** apply G, repeat G → identical view, and no duplicate ledger state event.
- **Concurrency:** 20 parallel mixed-generation attach, clear and release → final state equals the highest generation's
  intent. Parallel reserve and voucher reservation for one member serialise, and available points stay consistent.
- **Direct member access:** member token on every service route → 401/403. Removed member write routes → 404. Member GET
  of own hold → 200; of another member's hold → 404.
- **Service authorization:**
  - refused: wrong audience, wrong or unverified email, expired Google token, member token on a service route, events-api
    SA calling redeem;
  - kill switch off → 503.
- **Sessions at reserve:** service token without a member session → refused. Expired member token → 401. Signed-out
  session → 401. Suspended member → reserve refused, but redeem and release succeed (if F7's decision is accepted).
- **Voucher regression:** the existing redemption integration suites pass unchanged, and the voucher expiry sweeper leaves
  event holds untouched.

**Events (real PostgreSQL restricted roles, stand-in updated to the fenced contract):**
- **F2e regression:** Rewards never shows a null attempt while B is open, and the late clear is refused.
- **F3a regression:** settlement with `hold_released` escalates once, no tickets.
- **Expired customer session after checkout:** settlement, release and recovery succeed with service identity only (no
  member token configured for the worker).
- **Worker recovery:** a worker crashes after Rewards applied G; the takeover replays G idempotently; the old worker's late
  G−1 is refused.
- **Concurrency:** createIntent, cancel webhook and release racing.

## 8. Test plan with the actual local Rewards service and the Stripe sandbox (after approval; separate from stand-in tests)

- **L1 — Rewards `api.ts` route module, local:**
  - the new route module mounted by the harness on an isolated port and database, as `accqui_api` (not the owner);
  - the local OIDC issuer stands in for Google, and the report must say so;
  - rerun LOCAL-R A1–A5 and E2E B1–B2: every attack is refused and every legitimate flow succeeds.
- **L2 — Stripe test mode:**
  - isolated Events stack on new ports and a new database, dedicated test event and orders, Rewards L1 instance;
  - a separate `stripe listen` forwarding only to that stack; unknown-intent events from the main stack are expected to
    appear as escalations, not settlements;
  - scenarios: success; decline then success on the same intent; cancel then new attempt; 3DS; delayed webhooks (listener
    stopped, then `stripe events resend`); duplicate delivery; settlement after the member token expired (short-lived
    harness token).
  - Never the main stack's databases, the £30 order or live keys.
- **L3 — hosted staging:** not authorised; needs a separate approval.

## 9. Decisions requested

1. **Approve the Rewards backend scope in §4** (accqui-mobile, stacked on a rebased PR #7; no mobile client files).
2. **F7:** should service redeem and release proceed for suspended members? Recommended: yes.
3. **Identity (§6), with ID-01:** the verifier approach (same interface, Events implementation, shared vectors); the Events
   staff role model and super-admin bootstrap; subject-ref namespacing across the Identity Platform cutover.
