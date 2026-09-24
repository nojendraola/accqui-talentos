# Events staging release check — PR #105, 23 September 2026 (INTERIM)

**Status: in progress.** S1 and S4 done; S2 (door phone) and S3 (refund and attention) pending.
Phase A (staging) approved by the owner on 23 Sep. **Phase B (production) is NOT approved.** The
website is out of Phase B. Refunds stay manual; nothing here is a refund feature.

## What is deployed on staging (`accqui-rewards-staging`)

| Piece | Now | Rollback to |
|---|---|---|
| Candidate commit | `2463770` (PR #105 head, `main` 7c9361e merged in; hosted CI green, run 35850551496) | — |
| Events API `accqui-events-api-stg` | `00010-pcz`, `events-ticketing@sha256:f7474b8b…` | `00009-hn6`, `…@sha256:77dc755d…` (3a1f97e) |
| Events worker job `accqui-events-worker-stg` | `…@sha256:f7474b8b…` | `…@sha256:77dc755d…` |
| Events website `accqui-web-events-stg` | `00016-jxx`, `accqui-web-events@sha256:511bd477…` | `00015-2dt`, `…@sha256:0d09a3db…` |
| `events_stg` schema | migrations **001–018** | 016–018 are additive; old code verified on them (545/545) |

Images were built in Cloud Build from a clean `git archive` of `2463770`, with the build service
account `accqui-rw-build-staging`. Settings on every service unchanged (image-only updates).

### The migration record was empty (found and fixed)

Staging's Events schema had 001–015 applied, but `public.ticketing_migrations` held **no rows**, so
the runner started again at 001. Timeline of `accqui-events-migrate-stg` (new job, mirrors
production's; `postgres` user, secret `accqui-rewards-migration-db-staging:2`, identity
`accqui-rw-migrate-staging`):

| Execution | What | Result |
|---|---|---|
| `bc6gq` | first run | 001 failed on `column "max_per_account" does not exist`; 001 is one transaction, so it rolled back — nothing changed |
| `4t4nb` | read-only diagnosis (`diagnose-staging-migrations.sh`) | 001–015 present by their own markers, 016–018 absent, 21 tables, tracking table empty |
| `h2dr6` | guarded baseline (`phase-a-baseline-then-deploy.sh`) | recorded exactly 001–015; refuses unless the list is empty, 015 present, 016 absent |
| `pcgq6` | migrate | applied **016, 017, 018**, skipped 15 |
| `q29sk` | migrate (re-run) | applied none, skipped 18 |

Production is not affected: its migrate job's log (22 Sep) shows 001–016 applied and recorded by this
same runner.

## Test setup

- Staging website: `https://accqui-web-events-stg-872601241637.europe-west2.run.app`.
- Accounts: `events-staging-customer-1@staging.accqui.test` (holds `EVENTS_ADMIN`; member
  `accqui:3235527a-…`) and `-2@` (plain customer; refused staff access, 403 `operations_forbidden`).
  Passwords only via Secret Manager, never printed (`staging-session.sh`).
- Points before: customer 1 **2,000** confirmed/spendable; customer 2 **0**.
- Stripe: test mode. The API refuses a live key without `EVENTS_ALLOW_LIVE_STRIPE_KEY`, which staging
  does not set, and it started with `payments: stripe`; the web build uses a `pk_test_` key.
- Dedicated event **"Release check 23 Sep"**, `80ffe8a7-c840-40eb-84d6-7f3e10b8e983`, 15:00–17:00
  BST, £12.00 / £10.00, allocation 6. "Chiragi's Navratri Garba 2026" was not touched.
- Door roles for customer 1 on that event only (`grant-door`): `EVENT_MANAGER`, `SCANNER_OPERATOR`.

## Results so far

### S1 — points purchase and release of an abandoned checkout (hosted Rewards, real identities)

| Step | Server evidence |
|---|---|
| Order `9f9ee32b…` (customer 1, 2 tickets, 800 points, £20.00 on test card) | Stripe webhooks 200 at 13:29:58Z; `SETTLE_ORDER` done 13:30:22Z (worker identity redeems at Rewards); `ISSUE_TICKETS` done 13:35:14Z |
| Points spent | customer 1 confirmed **2,000 → 1,200** |
| Order `4850ad40…` abandoned on the payment page (800 points held) | before: `PENDING_PAYMENT`, hold `HELD`, customer 1 held **800** |
| Staff cancel of its Stripe test payment | `cancelled`, `cannotSucceed: true`, nothing released |
| Staff release as `PAYMENT_ABANDONED` | 200 `RELEASED`; hold `RELEASED`; customer 1 held **800 → 0**, spendable **400 → 1,200** |
| Inventory | 6 allocated, 4 remaining after these two orders |

What S1 does NOT prove: the two release reasons #105 corrected (`order_abandoned`,
`points_hold_failed`) occur only in timing races. They were proven against the real Rewards code
locally (PR #105 description). Staging proves release through the hosted service with real Google
service identity and real member sessions.

### S4 — closing sales while a checkout is open

| Step | Server evidence |
|---|---|
| Customer 2 reserved order `bee1a438…` (1 ticket, card only) and stopped on the payment page | — |
| Close sales (`close-sales`, as customer 1 / `EVENT_MANAGER`) | 200 at **14:01:55Z**; checkout window 300 s |
| Event left the public catalogue | `GET /v1/events/80ffe8a7…` 404; not listed |
| Payment completed on the already-open page; confirmation page after the close | web **200** at 14:02:46Z (before #105 this page answered "Page not found"); Stripe webhooks 200 at 14:02:47Z |
| Order paid and issued | `SETTLE_ORDER` done 14:05:18Z; `ISSUE_TICKETS` done 14:10:15Z |

Not exercised on staging: reloading the PAYMENT page after the close (no reload in the logs). The same
fix covers it; the browser test `events-payment-after-close.spec.ts` proves it in CI.

### Pending

- **S2 door (phone):** tickets `51580-9C0E6` (customer 2 — normal admit, then sync and handover),
  `1EA30-314D0` (customer 1 — marked not valid, then still admitted on the OLD pack),
  `EB93C-51854` (customer 1 — marked not valid, then refused on the NEW pack). QR screenshots taken
  before any marking.
- **S3:** refund order `9f9ee32b…` in the Stripe test dashboard; acknowledge only its escalations.

## Findings during the check (not introduced by #105)

1. **No screen releases an abandoned unpaid checkout** (customer or staff). Reserving opens a Stripe
   payment immediately, and release needs a staff API call to cancel it and another to release. After
   sales close, every such order blocks the door pack (`RESERVATION_UNRESOLVED` / `PAYMENT_OPEN`).
   **Needs a decision before public sales.**
2. **No screen grants door roles** (`EVENT_MANAGER`, `SCANNER_OPERATOR`); API only.
3. The door page answers a signed-in person without a role (403) with "Page not found" — by design,
   but confusing to staff.
4. Staging has no email transport (`ticketMail: none`), so every order's `DELIVER_TICKETS` retries and
   will be abandoned after ~1 hour, feeding the attention alert. Staging configuration only.
5. The website header's "Sign in" goes to `next=/portal`, which staging cannot serve (no service key):
   "A server error occurred". Use `/auth/signin?reauth=1&next=…` on staging.
6. Pre-existing staging attention items, **left untouched**: 1 escalated payment event and 1 abandoned
   work item (as reported by the first worker run on the new image). Not acknowledged, not retried.

## Scripts (in this directory)

`phase-a-staging.sh`, `diagnose-staging-migrations.sh`, `phase-a-baseline-then-deploy.sh` (already
run; kept as the record), `staging-session.sh` (signs in the two synthetic accounts from Secret
Manager; `check | points | order | grant-door | close-sales | abandon`). Every staging change was run
by the owner in their own terminal.
