# Events ticketing v1 — design and implementation contract

Status: implementation contract, 14 September 2026. The Figma design was explicitly
APPROVED on 14 September 2026, so the design gate is satisfied and bounded
implementation increments may proceed when separately authorized. This is NOT launch
approval: no deployment, hosted migration, live Stripe activation, production financial
write or merge to main is authorized, and the O1/O2/O3 offline operating policies remain
unapproved.

## Plan and ownership

Codex owns `dev/codex/events-ticketing-v1`, isolated worktree created from `origin/feat/rewards-web-v1` at `14e4933`. PR #23 remains open; target that integration branch. Original dependency-remediation checkout at `ca7d6e2` is preserved. Fresh fetch discovered PRs #25–30; inspected the latest identity gateway at `origin/ola/partner-invitation-admin` (`430f34d`) and identity branch (`587109a`). Do not absorb these unmerged workstreams implicitly.

1. ~~Design customer, staff and scanner workflows in Figma; review responsive and failure states; obtain explicit approval.~~ **DONE — approved 14 September 2026.**
2. Pure deterministic money/points core: `src/lib/events/pricing.ts` plus unit tests. No I/O, no schema, no routes. **DONE** — see the design review's implementation progress section.
3. Event administration and discovery: gated TalentOS routes, Cloud Run service skeleton, isolated PostgreSQL schema, staff grants and audits.
4. Inventory and orders: transactional reservations, immutable line prices, Rewards reservation contract and deterministic calculations. BLOCKED: the order-scoped Rewards hold contract does not exist on any `accqui-mobile` branch (verified below).
5. Stripe test checkout: server amounts, webhook inbox, fulfillment saga, outbox/reconciliation and staff recovery.
6. Tickets, delivery and My tickets: one signed credential per ticket, order grouping, retryable email. **DEVELOPMENT increment built 16 September 2026** on `claude/events-ticketing-v1-tickets`: test tickets under a development trust domain, email captured to files and never sent. See [Events tickets](events-tickets.md), which records where this contract and the implemented states differ. Production keys and a real email provider remain.
7. Installable scanner: one offline authority, durable pack/admission storage, reconnect and controlled handover.
8. Identity bridge and staging verification: durable mapping, session continuity, real dependency contract tests and browser/device matrix.

No production deployment, hosted migration, live Stripe activation, production financial writes or merge to main is authorized. Design approval does not change this.

## Product and data boundaries

Accqui resells its purchased allocation. One general-admission type per event; multi-ticket orders, no seating or transfers. Customer journey: Partners → Events → details → quantity → points → pay → tickets. No booking fee. Partner merchants cannot administer events merely because they hold partner access.

Design feedback: use the official Accqui logo assets through the existing Logo
component convention. The My tickets navigation shortcut belongs inside Partners
and its Events/booking/ticket routes. Do not expose it in the global homepage or
unrelated app navigation. Leaving Partners removes the shortcut; do not persist
a global visibility flag just because the user previously visited Partners.
Direct authenticated ticket links still require normal order ownership checks.

TalentOS keeps the frontend. Proposed same-origin `/api/events/*` gateway forwards verified user context to authoritative Cloud Run ticketing services. It owns no booking logic. Identity Platform authenticates ticketing users through the phased bridge below. Cloud SQL PostgreSQL `ticketing` schema owns events, allocation counters, reservations, orders/lines, payments, tickets, admission records, scanner authorities/packs, webhook inbox, outbox, recovery operations and audit events. Separate migration owner and restricted runtime/worker roles; no unrelated tables or browser database grants.

Rewards Cloud SQL ledger alone owns available points and holds/redemptions/reversals. Ticketing records immutable operation references, never a mutable balance. Cloud Storage holds artwork and generated assets. Secret Manager and keyless service identities provide secrets/signing access. Private signing keys remain server-side. Cloud Run worker handles leased outbox jobs with backoff, dead-letter visibility and periodic reconciliation; Cloud Tasks may dispatch jobs but the SQL outbox remains durable intent.

Material integration conflict: current ACC-010 and Rewards architecture name Supabase as canonical web identity. The requested destination is GCP for all users. Preserve the current authority during transition; add a reviewed successor contract, never silently replace existing flows. ID-01 / PR #25 overlaps this work: agree the shared mapping/assertion interface before changing its files. Netlify → private Cloud Run keyless identity is unresolved in existing architecture; resolve in staging without publicizing private workers or creating long-lived service-account keys.

## Money and deterministic rounding

All monetary inputs are bounded safe integers in GBP pence; all points are nonnegative bounded integers. Validate `0 <= minimumPence <= regularPence`; provider minimum charge/zero-cash handling must be validated before publishing. No fee or AI pricing.

For quantity q, price R, floor M, requested points P and authoritative available A: discount pence D = min(floor(P / 2), floor(A / 2), q × (R − M)). Applied points = 2 × D. Odd/unusable points are not debited. Display the rounded accepted value before payment; a changed quote requires reconfirmation. Negative, fractional, unsafe or out-of-range inputs fail validation, never coerce strings/null into authority.

Distribute D evenly by ticket ordinal: base = floor(D/q); the first D mod q tickets receive one extra penny discount. Each line freezes ordinal, regular/minimum/discount/cash pence, applied points, event/pricing version, currency, and terms version. Sums must reconcile; each cash price stays above its floor. Three £12/£10 tickets accept at most 1,200 points with £30 due; request 401 points on one ticket applies 400; request 399 applies 398 (£1.99). Request 2 points on three tickets gives discounts [1,0,0] pence. Return the actual accepted breakdown and require customer acceptance before collecting cash.

## States and invariants

| Entity | States / guards |
| --- | --- |
| Event | DRAFT → PUBLISHED → SALES_CLOSED; DRAFT/PUBLISHED/SALES_CLOSED → CANCELLED. Reopening requires explicit audited policy and no scanner freeze. |
| Inventory reservation | HELD → PAYMENT_PENDING → COMMITTED; HELD/PAYMENT_PENDING → RELEASE_PENDING → RELEASED only after provider finality, or RECOVERY_REQUIRED. TTL alone never frees payment-capable inventory. |
| Order | RESERVING → AWAITING_PAYMENT → PAYMENT_PROCESSING → FULFILLING → CONFIRMED; cancellation/failure → RECOVERY_REQUIRED or CANCELLED; refund → REFUND_PENDING → REFUNDED. No backwards transitions from stale events. |
| Points operation | REQUESTED → HELD → REDEEMED; HELD → RELEASE_PENDING → RELEASED; REDEEMED → REVERSAL_PENDING → REVERSED; UNKNOWN is reconciled by durable operation ID. |
| Payment | NOT_CREATED → PENDING/ACTION_REQUIRED/PROCESSING → SUCCEEDED or CANCELLED; failure may be retryable within same attempt; cash recovery REFUND_PENDING → REFUNDED, with failures separately recorded. |
| Ticket | ACTIVE → USED or INVALIDATED; use/revocation history is append-only, not overwritten by refunds. No active ticket before verified cash and committed redemption. |
| Scanner | UNPREPARED → PREPARING → READY → CLOSED; synchronization state and connectivity are separate. READY requires verified durable storage. |
| Recovery | REQUESTED → INVALIDATION_PENDING → CASH_PENDING → POINTS_PENDING → COMPLETED; retryable error and needs-review are separate metadata. |

Allocation update locks event inventory and rejects quantity below all outstanding commitments (held, payment-pending, confirmed and unresolved recovery as appropriate). Reserve inside a single SQL transaction with the allocation row locked. Conditional counter update and database checks enforce `held + committed <= allocation`. **Superseded 16 September 2026: there is no per-account limit** — a customer may buy up to the remaining allocation (DECISIONS.md; migration 009; `events-quantity-and-points.md`). Unique `(member, idempotency_key)` plus request hash; changed payload returns conflict. No external network call inside the SQL lock transaction.

## Proposed API contracts (not implemented endpoints)

All mutations require Idempotency-Key, schema validation and version preconditions. Cookie gateway mutations require same-origin/CSRF protection. Cloud Run independently validates identity, scope, event and staff grant. Authenticated responses are no-store. Error envelope: `{code, message, operationId?, retryable, fields?}`; 401 unauthenticated, 403 unauthorized, 404 absent/not-owned, 409 stale/conflict/sold-out, 422 invalid, 503 dependency unavailable. Do not expose secrets or provider internals.

| Endpoint | Request → response / authority |
| --- | --- |
| GET `/events`, `/events/:id` | Published catalogue, paginated; availability is advisory. |
| POST `/events/:id/quotes` | `{quantity, requestedPoints}` → `{quoteId, expiresAt, version, lines, totals, appliedPoints}`. Verified member; read Rewards. |
| POST `/orders` | `{quoteId, acceptedVersion}` → `{orderId, state, holdExpiresAt, operationId}`. Atomically reserve allocation/limit then enqueue points hold. |
| POST `/orders/:id/checkout` | Owner; accepted frozen quote and confirmed points hold → Stripe Checkout Session client secret, order state. Only regular test Payments account. |
| GET `/orders/:id`, `/me/tickets` | Owner-only current status, per-ticket credentials only after fulfillment; no browser-success issuance. |
| POST `/webhooks/stripe` | Raw signed body → durable unique inbox receipt; verify environment/account, object/order binding, amount/currency and server-retrieved state. |
| POST/PATCH `/staff/events[/:id]` | Event metadata, price/floor, allocation, timezone, opening/closing, limit, artwork reference and expected version → audited event revision. Explicit publish/close/cancel actions. |
| GET `/staff/orders`, `/staff/tickets/:ref` | Staff grant, bounded search and audit; no public reference oracle. |
| POST `/staff/orders/:id/delivery-retries` | Existing confirmed credentials only → durable delivery operation. |
| POST `/staff/orders/:id/recoveries` | `{reason, ticketIds, expectedVersion}` → previewed immutable line refund amounts, operation ID; authorize refund capability separately. No arbitrary cash/points entry. |
| POST `/staff/events/:id/scanner-preparations` | Device public identifier, event version → one authority/epoch and signed manifest after cutoff/finality checks. |
| GET `/scanner/packs/:id` | Event/device-scoped pack and verification keys; server authorization required to prepare/download. |
| POST `/scanner/admissions/sync` | `{authorityId, epoch, records:[{recordId,ticketId,sequence,deviceRecordedAt}]}` → per-record acknowledgements/conflicts and cursor. Preserve client vs server time. |
| POST `/staff/events/:id/scanner-handovers` | Old authority surrender/sync proof and new device → controlled transfer; unreachable old device cannot be silently superseded. |
| POST `/identity/bridge` | Server-verified existing credential + one-time nonce → mapped ticketing identity/session; never accepts browser-provided account ID as proof. |

Rewards service contract proposal: reserve `{orderId, memberId, points, expiryPolicy, idempotencyKey}`; inspect operation by order/key; redeem existing hold; release hold; reverse exact redemption lines. Each returns durable ID, state, amount and member/order binding. A hold must not independently expire while its payment remains completable. No invented production endpoints or local substitute ledger. Explicit development adapter may simulate these outcomes in isolated fixtures only and must fail closed in hosted production.

**Verified against `accqui-mobile` on 14 September 2026 — this contract DOES NOT EXIST
yet on any branch.** Checked `main` (`881c00b`) and every open branch and pull request:
`ola/supabase-rewards-identity` (`b9db817`, PR #1), `ola/supabase-partner-read-bridge`
(`34e7f98`, PR #2), `ola/partner-invitation-activation` (`297b5e4`, PR #3) and
`ola/partner-invitation-admin` (`91d381a`, PR #4). The full path list in
`backend/contracts/openapi.yaml` at the branch tip contains no order-scoped points
operation. What exists is `GET /v1/points/balance`, `GET /v1/points/activity`, and a
points reservation bound to an OFFER: `POST /v1/redemptions` (`reserveLocalOffer`,
"Reserve points for one local offer"), with states
`reserved | revealed | redeemed | released | expired` and a `reservationExpiresAt`.

So the needed primitive — reserve, redeem, release, reverse against a durable operation
id — exists in the ledger, but its only API surface requires an `offerId` and issues a
one-use merchant voucher code. Events has no offer and needs no voucher, so it cannot
reuse that endpoint and MUST NOT be built on it. A new order-scoped variant is required
in `accqui-mobile`, owned by that repository. Note for whoever builds it: the existing
reservation carries a scheduler-driven expiry
(`POST /v1/internal/redemptions/expire`, "Expire a bounded page of stale reservations
and return their points"). That job acts on VOUCHER reservations and is not itself an
Events conflict, but an order-scoped hold sharing that mechanism would need an explicit
carve-out, because an Events hold must not expire while its payment can still complete.
Until this contract exists and is agreed, Events increment 3 (inventory, orders and
points integration) cannot start.

## Distributed failure handling

Persist every external intent in the same transaction as its local state transition. Workers lease outbox rows; stable external idempotency keys survive retries/timeouts. Deduplicate webhook IDs and business transitions independently. Webhook order is not authority: retrieve current Stripe object and reconcile monotonically.

1. Reserve inventory, freeze accepted price, enqueue Rewards hold. On unknown hold result query its durable ID; do not create another hold. Denial releases inventory only when no payment exists.
2. Confirm hold, create one retryable Stripe Checkout Session/attempt for frozen server total using supported Payment Element. Browser sees provider components only. Any new attempt requires proving old attempt cannot settle. Ordinary Stripe account, no Connect.
3. Success webhook/reconciliation validates paid amount/currency/account/test mode; persist cash success then redeem hold idempotently. Unknown Rewards result remains FULFILLING, retains commitments, and is polled/retried. Browser shows “Payment received; confirming tickets”, not QR tickets.
4. After verified redemption (or explicitly zero points), transaction commits inventory, inserts q unique ticket ordinals/credentials exactly once, confirms order and queues email. Signing/asset failures remain retryable before exposing ACTIVE credentials. Email failure changes delivery state only; My tickets stays available.
5. Expiry stops new checkout attempts, requests provider expiration/cancellation, then verifies provider finality. PROCESSING/unknown keeps inventory and points committed. A success racing expiration enters fulfillment if promises can still be honored. Otherwise cash refund plus release/reversal completes before marking compensated; never issue over allocation. An unexpected late success after release follows mandatory refund recovery, never assumes inventory exists.
6. Staff refunds/cancellations preview exact stored line amounts; invalidate affected tickets first subject to scanner freeze, then refund cash and reverse redeemed points idempotently. Retain failed/unknown stages, provider IDs and admission history. Replay resumes, not double-refunds. Cancellation queues all affected orders and blocks new sales. Already-used ticket handling and partial refund approval remain explicit policy, not automatic eligibility.
7. Reconciler detects cash-without-fulfillment, redemption-without-cash, stuck release/refund, missing credentials/email, provider total mismatches and inventory counter drift. Alert with IDs/age, never raw tokens/card data. Do not auto-correct ledger discrepancies by inventing points.

## Offline admission — material policy proposals awaiting approval

**O1: freeze before preparation.** Close sales, drain payment/recovery work and snapshot final tickets before issuing an offline pack. No post-pack sale or fulfillment can be promised offline entry. Pack includes version, event, expiry, authority/epoch, ticket IDs/references/status and public verification keys, signed manifest/hash/count. No purchaser email/name needed. Proposed pack maximum age 24 hours, expiry event end + 2 hours; values require approval and explicit event end time.

**O2: revocations after preparation.** Queue refund/cancellation admission changes until the active device reconnects, syncs admissions, installs and acknowledges a fresh pack. If urgent cancellation cannot wait, stop admission through venue operations; the app cannot remotely revoke an offline pack. Show pending state to staff; never claim refunded tickets are rejected on an unreachable phone. Approval of financial refund and operational door stop must be recorded.

**O3: handover/loss.** Only one active offline authority per event. Handover requires old device online, all scans synchronized, pack surrendered/deleted, and physical removal from the door before enabling replacement. No TTL-based automatic takeover: old disconnected device may still be scanning. Lost/unreachable device means stop offline admission and obtain controlled incident review; no silent second authority. Cloned/browser-restored storage cannot supply a cryptographic guarantee of one physical device, so explicit device custody is an operational dependency.

Implementation: standard QR payload with version, key ID, ticket ID, event ID and digital signature (proposed P-256/SHA-256 Web Crypto-compatible encoding, strict canonical bytes). Generic readers can read it; only Accqui scanner decides admission. No third-party scanner compatibility claim. Ticket status derives from signed pack plus durable local scans; signature alone is insufficient.

Install scoped PWA/service worker without intercepting unrelated auth/app traffic. Cache versioned app shell and atomically stage/verify an event pack in IndexedDB; read back data/hash, check expiry and test transaction capability before READY. A device with evicted/quota-failed/incomplete storage fails closed. Persist admission and unique event/ticket constraint in one IndexedDB transaction before green success, including multiple tabs (single scanning session coordination). Manual reference lookup resolves only an exact ticket in verified pack and uses the same admission transaction. A write failure never shows success.

Reconnect uploads immutable record IDs and sequence, server enforces unique event/ticket and authority/epoch, returns conflict per record, and acknowledges before local queue deletion. Conflicts are reviewable, never silent success. Keep pending admission evidence through expiry until server acknowledgement; remove expired personal-free pack promptly, retain minimum unsynced journal encrypted/isolated as feasible and surface required sync. Pack removal/logout must not silently discard unsynced records. Device clock rollback, app update, restart, multi-tab race and storage eviction need explicit fail-closed tests. Browser storage durability is conditional, not an absolute guarantee; supported device policy follows measured physical-phone tests.

## Identity migration and session continuity

**Verified on 14 September 2026:** the Rewards API's dual-provider identity support
EXISTS but is unmerged. On `accqui-mobile` `main` (`881c00b`),
`backend/src/runtime/composition.ts` wires only `createIdentityPlatformVerifier`, so
that deployment accepts Identity Platform / Firebase ID tokens alone. On
`ola/supabase-rewards-identity` (`b9db817`, PR #1, open draft),
`backend/src/runtime/auth.ts` adds `createSupabaseIdentityVerifier` (ES256, issuer and
audience pinned, anonymous identities refused, `user_metadata` never mapped to
authority, and a live `/auth/v1/user` introspection for mutations so revocation and
email confirmation stay current), `createMemberIdentityVerifier` to route by the
untrusted issuer before strict verification, and `memberSubjectRef()` namespacing web
subjects as `supabase:<uuid>` so existing Firebase subjects stay byte-for-byte
compatible. Events must consume this bridge rather than design a second one, and must
not change its files without ID-01's agreement.

Inspected `src/app/auth/actions.ts`: server password sign-in/signup, Google OAuth via Supabase PKCE, retained magic-link action and password reset. `src/app/auth/callback/verify/route.ts` exchanges codes server-side. `src/lib/supabase/server.ts` uses per-render cookie SSR; `src/proxy.ts` calls getUser for refresh. Native `/v1` uses `src/lib/auth/actor.ts` to verify bearer tokens with getUser, deliberately without cookie fallback. Latest PR stack gateway validates claims/session subject before forwarding a bearer token to Rewards. No password hash format or export feasibility was verified from a hosted project; do not claim a bulk import will work.

Phase A: keep existing Supabase sign-in/session routes. Server verifies current user/session, then bridge verifies issuer, audience, signature, expiry and disabled/revoked status as required. Durable mapping has unique `(issuer, subject)` and GCP UID linked to the stable TalentOS account ID and existing Rewards member. Store verification provenance, version, timestamps and audit, not passwords/tokens. Conflicting mappings fail closed. Existing Firebase accounts require authenticated proof of both identities or a reviewed migration record; never email matching alone, verified or otherwise as the sole proof of account ownership.

Phase B: one-time nonce-bound bridge exchanges produce an Identity Platform session for ticketing while retaining existing Supabase session. Importing account records does not import active sessions. On invalid session ask for normal reauthentication with safe return to preserved order; on provider outage show retry without destroying unrelated session. Refresh, logout, disable and revocation semantics across both authorities need staging verification; a logout must terminate/revoke bridge sessions too.

Phase C (separate production approval): test password hash compatibility/import or just-in-time verified sign-in migration with no stored plaintext; configure Google provider subject continuity and verified redirect URLs. Roll cohorts gradually with duplicate-account/conflict metrics. Do not retire Supabase until unrelated applicant, renter, admin, property and API flows pass with retained IDs. Rollback disables new bridge issuance and cohort routing, retains mappings/audit/orders, revokes affected GCP sessions, and resumes old sign-in. No deletion or rekeying of existing account-linked product data.

## Verification and release evidence plan

After design approval: `npm run lint`, `npx tsc --noEmit`, test TS check using repository test config, `npm run test:unit`, `npm run build`, relevant `npm run test:e2e`, and `npm audit` for every affected package/worker. Use current repository configs after dependency PR integration; do not count inherited CI results as new evidence. No application checks claimed for this documentation/design increment.

Unit: floors, odd points, multi-ticket distribution, bounds, freeze and refund sums, state guards, malformed QR/signature/event/status, idempotency request conflicts. Real disposable PostgreSQL: concurrent last-ticket/member-limit reservations, privileged-role denial, allocation reduction, unique fulfillment and audit/outbox atomicity. Staging provider tests: duplicate/reordered webhook, unknown calls, SCA/delayed payment/expiry race, Rewards hold/redeem/release/reverse retries, refund partial success and email failure. Browser: quantity/points totals, keyboard/error focus, unauthorized admin, checkout return pending, My tickets ownership; scanner offline shell/pack persistence, restart, write failure, duplicate manual/camera scans, multi-tab, reconnect conflict, expiry, handover denial and revocation freeze.

Physical browser matrix required: supported iPhone Safari installed PWA and Android Chrome installed PWA, record OS/browser versions, camera, service worker upgrades, quota/persistence, device restart and background termination. Playwright emulation alone does not satisfy phone verification. Device/version support remains unclaimed until tested.

Rollback: feature gates stop new bookings/scanner preparation; continue webhook, reconciliation, refund and delivery workers for existing commitments. Do not simply stop workers or delete tables on rollback. Preserve ledger/financial history and signing verification keys through ticket validity. Roll back UI/gateway independently via reviewed PR; schema rollback is additive/forward repair, never destructive deletion of orders. No production action until separate release approval.

## Sources and remaining decisions

Reference checked 14 September 2026: [Stripe payment lifecycle](https://docs.stripe.com/payments/payment-intents), [Identity Platform migration](https://cloud.google.com/identity-platform/docs/migrating-users), [Fatsoma discovery](https://www.fatsoma.com/). Fatsoma is interaction inspiration only. Verify exact provider/SDK contracts again before coding.

Required decisions: explicit Figma approval; O1/O2/O3 operational policies and pack timing; shared ID-01 mapping/assertion ownership and keyless ingress; Rewards hold lifetime and reversal API availability; zero-cash/provider minimum amount policy; refund authority/used-ticket rules; event end field; staging projects/account/keys/email sender and physical test devices. No unanswered item is silently treated as approved.
