# Accqui team handoff

Last updated: 12 September 2026

This file is the durable starting point for developers and coding agents on any computer. GitHub synchronises code; these checked-in documents synchronise context. A chat transcript is useful history, but it is not the source of truth for architecture, ownership or release state.

## Repositories

| Product | Repository | Purpose |
| --- | --- | --- |
| Website and web portals | `nojendraola/accqui-talentos` | `accqui.com`, Supabase web identity, renter web experience, partner portal and admin |
| Mobile and Rewards service | `nojendraola/accqui-mobile` | Expo iOS/Android app and governed Rewards API backed by Cloud SQL |

The web Rewards work is on `feat/rewards-web-v1`, commit `a811c6a`, with draft PR #23. Its Netlify deploy preview is `https://deploy-preview-23--accqui.netlify.app`. Production is unchanged.

## Current state

- **Continuation handoff (16 September 2026, ~21:40 BST):** [CONTINUATION_HANDOFF.md](CONTINUATION_HANDOFF.md)
  records exact next steps, worktrees, PRs, running services, Stripe status and open issues.

- **16 September 2026 (evening): bounded Stripe test-mode verification and cancellation.**
  Draft PRs #43–#47 are stacked on #42. Decline, browser closure, redelivery, delayed delivery
  and worker restart, Rewards outage, and both cancel-vs-success races were run against Stripe
  test mode, with fault injection labelled
  ([§15](LOCAL_STRIPE_HANDOFF.md#15-bounded-stripe-test-mode-verification-16-september-2026)).
  3-D Secure completed in a browser is still pending.
  A decline no longer clears the payment attempt (Stripe keeps the intent payable), and release
  refuses unless Stripe reports every intent `canceled`. Staff can cancel an attempt through
  Stripe (`POST /v1/staff/orders/:id/payment/cancel`).
  **Refunds, cancellations and disputes are handled manually**; no feature is to be built. Pages
  and the ticket email say: "For refund or cancellation requests, please email ola@accqui.com."
  The proposal in `architecture/events-refunds-proposal.md` is DEFERRED; its questions are not
  requested.
  CI now runs the Events tests in a dedicated job (#47).
  The scanner's offline verification core (Web Crypto) exists; admission, packs and devices do
  not (O1/O2/O3 unapproved).

- **16 September 2026: the local stack runs on a real Mac, and development ticket
  issuance exists**, on `claude/events-ticketing-v1-tickets`, stacked on
  `claude/events-local-mac-setup`, which is stacked on `claude/events-ticketing-v1-stripe`.
  *Setup branch:* PostgreSQL 15+ is now required and enforced (the Rewards chain fails
  on 14), a macOS locale fix for PostgreSQL 16, a stop script that no longer stops
  unrelated projects' servers, copy that follows the resolved Rewards seam, and a
  confirmation page that shows a paid order's frozen amounts instead of re-quoting it
  against the post-redemption balance. See [the Mac findings](LOCAL_STRIPE_HANDOFF.md#12-run-on-a-mac-16-september-2026-what-was-measured).
  *Tickets branch:* migration 007 plus `tickets.js`. One signed **test** ticket per
  frozen order line, issued by a durable outbox item only after an observed,
  amount-matched payment and a Rewards-confirmed points redemption, all re-checked by
  PostgreSQL. Standard QR codes (ES256, **DEVELOPMENT** trust domain, refused by a
  production verifier), My tickets owner-only in SQL, and email **captured to local files,
  never sent**. Read [Events tickets](architecture/events-tickets.md), including its
  table of conflicts with the older contract. **Still not built:** production signing
  keys, scanner/admission, refunds and invalidation, a real email provider, verified
  member identity.
  **Stripe:** this Mac reaches Stripe and the CLI is installed, but no test keys are
  configured, so **no Stripe call has been made**. All payment evidence to date is
  simulated.

- Events ticketing v1: the **Figma design was explicitly approved on 14 September
  2026**. Design metadata records the approval in
  `docs/design/events-ticketing-v1-figma.json`. Approval is visual only — it does not
  authorize deployment, migration, live payments, production financial writes or a
  merge, and the O1/O2/O3 offline operating policies remain unconfirmed.
  Read [Events architecture](architecture/events-ticketing-v1.md) before implementation.
  Figma: https://www.figma.com/design/Kyyi4Cv7gAQWO12UHozJEI .
  First application increment done: `src/lib/events/pricing.ts`, the pure money/points
  core, with 103 unit tests. No I/O, no schema, no routes, no UI, no integrations.
  Verified on branch `claude/events-ticketing-v1-pricing` from Events `19f68ce` in an
  isolated worktree: lint, `tsc --noEmit`, unit tests and production build all pass.
  [Design review and verification record](EVENTS_TICKETING_DESIGN_REVIEW.md)
  carries prototype entry points, limitations and the remaining approval decisions.

- **Two Events blockers were verified against `accqui-mobile` on 14 September 2026,
  across every branch and pull request, not just `main`:**
  (a) No order-scoped Rewards points hold/release/redeem/reverse contract exists
  anywhere. The only reservation primitive is offer-and-voucher-scoped
  (`POST /v1/redemptions`, `reserveLocalOffer`), which Events cannot reuse: its stale
  reservations are released by a five-minutely sweeper, and an Events hold must never be
  released by a timer. A contract-only PROPOSAL now exists at `accqui-mobile` PR #5
  (`docs/cto/EVENTS_POINTS_API_V1.md`) — **a proposal, not an endpoint**; no route, table
  or migration implements it. Events orders and reservations proceeded against an
  explicit development adapter that refuses to run in production, so this is no longer a
  blocker for building, but it IS still a blocker for anything real.
  (b) Dual-provider identity DOES exist, but unmerged: `accqui-mobile`
  `ola/supabase-rewards-identity` (`b9db817`, PR #1) adds a Supabase verifier,
  issuer-routed provider selection and `supabase:<uuid>` subject namespacing.
  `accqui-mobile` `main` (`881c00b`) still accepts Identity Platform tokens only.
  Events must consume that bridge, not build a second one.

- **To run the whole stack locally and take a Stripe test payment**, follow
  [Running Events checkout locally](LOCAL_STRIPE_HANDOFF.md). It covers the
  worktrees, a disposable PostgreSQL, both migration chains, the four processes
  and their separate environments, entering Stripe test credentials without
  pasting them anywhere shared, and the scenarios worth running. The scripts it
  drives are in `local/`.

- **Stripe test checkout and durable payment orchestration are implemented**
  (15 September 2026), on branch `claude/events-ticketing-v1-stripe`. Migration 004 adds
  payment intents, an append-only webhook event log and a durable outbox. Migration 005
  adds `orders.points_hold_status` and the constraint that makes an order unpayable until
  its points are actually held — read
  [the reservation sequence](architecture/events-orders-reservations.md#3a-the-reservation-sequence)
  before changing `orders.reserve`: inventory is reserved and **committed** first, and the
  Rewards call happens afterwards, outside any transaction.
  Read [Events payments](architecture/events-payments.md) before touching payment code.
  **NOTHING HAS BEEN TESTED AGAINST STRIPE.** No key exists; not one API call has been
  made. Signature verification is the real documented scheme and genuinely tested; the
  request shapes are written to the documented API and unexercised; everything else is
  tested against a development provider that agrees with itself.
  Card only, explicitly — NOT `automatic_payment_methods`. Stripe's delayed-notification
  methods (Bacs, SEPA, Pay by Bank, bank transfers) take days to settle, and a hold is
  never released by a timer, so one of those would hold a scarce seat and a member's
  points for a fortnight. Enabling one must be a code change, not a Dashboard toggle.
  **Paid is not fulfilled.** Ticket issuance does not exist; a settled order is PAID with
  `fulfilment_status = 'PENDING'` and the customer is told so. No screen shows a ticket,
  and the confirmation reads the order from the database rather than from a redirect.
  The payment surface **is** verified in a real browser against the whole local stack
  (`tests/e2e/events-payment.spec.ts`, 9 passing): the amount comes from the service, the
  page contains no field capable of taking a card, a settled order reads "Payment
  received. Your tickets are not issued yet" and shows no credential, and it gets there
  with the browser closed. Two limits, both measured rather than assumed: the provider is
  the development simulator throughout, and `next dev` does not hydrate in this sandbox,
  so nothing client-side is covered — the one test that needs an event handler is skipped
  with that reason written into it. Stripe itself is additionally blocked by egress:
  `CONNECT` to `api.stripe.com` and `js.stripe.com` is refused 403, and the Stripe CLI is
  not installed.

- **The website Events service can now call the real Rewards service** (15 September
  2026), on branch `claude/events-ticketing-v1-rewards-client`. Set
  `EVENTS_REWARDS_API_BASE_URL` and the Rewards seam resolves to `rewards-service`
  instead of the in-memory stand-in; points then move in the **shared Accqui ledger**,
  where a website Events hold also reduces what a merchant voucher can spend, and what
  the mobile app shows as available. The Rewards side is
  `nojendraola/accqui-mobile` PR #7 (migration 015, `accqui.event_points_holds`).
  Verified end to end locally: 2,470 available → 1,870 while held → 2,470 after release.
  **Still simulated:** payments, ticket issuance, and — importantly — the identity KEYS.
  The local demonstration signs tokens with a key the Rewards dev harness generates
  itself. The verifier is the production one; the key source is not, and nothing there
  shows a hosted identity token verifying anywhere.

- **Events orders and durable inventory reservations are implemented and verified
  against local PostgreSQL 16.13** (15 September 2026), on branch
  `claude/events-ticketing-v1-db`. Migrations 002 and 003 add `pricing_version`, orders,
  immutable per-ticket `order_lines` and reservation idempotency records.
  Read [Events orders and reservations](architecture/events-orders-reservations.md).
  What is REAL: events, allocation inventory, orders, frozen per-ticket pricing,
  idempotent reservations, concurrency, audit — all in PostgreSQL. (Purchase limits were
  listed here; they were removed on 16 September 2026 — no per-account cap.)
  What is an ADAPTER: the points balance, holds, redemptions and reversals, in memory,
  discarded on restart. What does NOT EXIST: payments, ticket issuance, refunds,
  scanning, offline admission, email, and verified member identity.
  **Inventory is never released because a timer fired** — see the architecture document
  before touching reservation code; a sweeper is the obvious change and the wrong one.

- **The migration-001 event price freeze was removed by migration 002.** Freezing
  `minimum_pence` after publication was the implementer's choice, not an approved
  requirement, and it was inconsistent (`regular_pence` was never frozen). Accepted
  per-ticket pricing is frozen on the ORDER instead.

- **GCP is the agreed destination for TalentOS databases and authentication** (owner
  decision, 14 September 2026). Events ticketing data goes to Cloud SQL PostgreSQL; the
  Rewards Cloud SQL ledger stays the sole authority for points; no Events table and no
  second mutable points balance may be created in Supabase. Booking, webhook and scanner
  services run on Cloud Run; artwork on Cloud Storage; credentials and signing keys in
  Secret Manager behind service identities. The frontend stays in TalentOS with
  browser → TalentOS → Cloud Run boundaries and no database credential in a browser.
  This decision does NOT authorize moving existing production data or users. See
  [TalentOS GCP migration](architecture/talentos-gcp-migration.md) for the inventory and
  the phased plan, [Events Cloud SQL design](architecture/events-cloud-sql.md) and the
  [order-scoped Rewards points API proposal](architecture/events-rewards-points-api.md).

- Events customer preview is on `claude/events-ticketing-v1-preview`. It renders the
  approved journey: the customer Partners area (`/app/discover`) carries the journey
  navigation and an Events entry point, then `/app/events` → event detail → checkout →
  sample confirmation → My tickets. Prices come from the tested `src/lib/events/pricing.ts`.
  Gated behind `EVENTS_PREVIEW_ENABLED="true"` AND `NODE_ENV !== "production"`; the whole
  subtree 404s otherwise, and the Partners entry point does not render. No Supabase
  dependency, no payment, no points movement, no email, no admissible ticket. 33 Events
  Playwright tests plus 14 guard unit tests.

- **Events PostgreSQL foundation is live against a local database** on
  `claude/events-ticketing-v1-db` (PR #34). `services/events-ticketing/` holds the schema
  (`db/001_events_foundation.sql`), a one-shot migrator, validation, the staff
  authorization seam, the repository and an HTTP surface. Staff can create, amend,
  allocate and transition events; customers discover published ones through
  `GET /v1/events`, which reads a view that cannot return a draft. 47 service tests, 36 of
  them against real PostgreSQL 16. **No Cloud SQL instance exists and nothing chargeable
  was provisioned.** The web app's `package.json` is untouched: the service is its own
  package with a single dependency (`pg`), following the existing `services/*` pattern.

- **Staff authorization is deliberately unimplemented for production.**
  `createProductionAuthorizer()` refuses every request and says why. It depends on
  `accqui-mobile` `ola/supabase-rewards-identity` (`b9db817`, open draft PR #1) —
  `createMemberIdentityVerifier()`, `memberSubjectRef()`, `parseOpsPrincipal()` and
  `activatePrincipal()`. The development authorizer cannot be constructed when
  `NODE_ENV=production`, requires `EVENTS_DEV_STAFF_AUTH` to be exactly `"true"` and a
  token of at least 24 characters, and grants access to a local database only.

- **My tickets scope**, asserted in `tests/e2e/events-journey.spec.ts`: present on
  `/app/discover`, `/app/partner/<slug>` and `/app/events/**`; absent from `/`, `/app`,
  `/app/rewards`, `/app/journeys`, `/app/rent` and the public `/partners` merchant page.
  Route-derived on the server every request — no cookie, no localStorage, no visited flag.

- **Correction to the infrastructure picture, independently checked.** A read-only
  Supabase account listing found the staging project carrying whole feature families this
  repository has no migration for (`property_walk_*`, document interpretation, sealed
  inspection versions; a table comment cites migration 0048 while this repo stops at 0040),
  and no visible database holds this repository's schema with production data. Treat
  `DB_BASELINE.md` and AGENTS.md applied-migration claims as documented, not verified, and
  re-introspect before any migration work. Detail:
  [TalentOS GCP migration](architecture/talentos-gcp-migration.md).

- Responsive renter, public partner, partner portal and Rewards admin interfaces are implemented.
- Netlify preview, CI build, lint, type checks, 899 unit tests and 114 Playwright tests passed for PR #23.
- Financial actions remain disabled until staging identity, API and reconciliation checks pass.
- `supabase/migrations/0040_rewards_partner_access.sql` is written but not applied.
- The website uses Supabase Auth; the first mobile Rewards API uses Firebase identity. The identity bridge is the next critical integration boundary.
- Cloud SQL remains authoritative for points, offers, journeys, rent awards, redemptions and settlement.

## Start-of-task checklist

1. Read `AGENTS.md`, `CLAUDE.md`, this file, `docs/DECISIONS.md` and `docs/WORKSTREAMS.md`.
2. Read the architecture document for the area being changed.
3. Run `git fetch --all --prune` and `git status --short --branch`.
4. Confirm the assigned workstream and its owner; do not start an overlapping implementation.
5. Create a dedicated branch from the workstream's stated base.
6. Record any assumption that changes product economics, authorization or data ownership before coding.

## Branch policy

- Until PR #23 is merged, Rewards follow-up branches start from `origin/feat/rewards-web-v1` and target that branch.
- After PR #23 is merged, new branches start from and target `origin/main`.
- Use `ola/<feature>` or `dev/<developer>/<feature>` branch names.
- Never let two people push to the same feature branch.
- Use a pull request for every merge. Resolve cross-workstream conflicts in an integration branch, not directly on `main`.

## Finish-of-task checklist

1. Update the relevant architecture and decision documents.
2. Run lint, application and test type checks, unit tests and relevant Playwright coverage.
3. Review `git diff --check` and confirm no secrets or local generated files are staged.
4. Commit with a focused message and push the feature branch.
5. Open or update the pull request with scope, safety boundaries, migrations, verification and rollback notes.
6. Update `docs/WORKSTREAMS.md` with the branch, PR and next dependency.

## Security and release rules

- Never share `.env` files, service-role credentials, signing keys or service-account keys through Git or chat.
- Database migrations are applied to staging first and are never applied merely because the SQL file exists.
- No agent or client decides points balances, reward eligibility or settlement.
- Production deployments, financial-write enablement and irreversible migrations require explicit approval.
