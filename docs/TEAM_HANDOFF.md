# Accqui team handoff

## 7 October Rewards-only essential mail — current, not activated

The user confirmed the single approved provider test reached the inbox. Do not
send another. Dedicated secret copies and the dedicated scheduler are prepared;
the scheduler remains paused and `OUTBOX_ENABLED=false`. Production queue audit
found zero active/stale/uncertain rows; historical repeated groups are not proof
of duplicate delivery and must not be replayed.

Local integration `ola/rewards-essential-mail-20261007` adds a fresh-only nonce
queue, a dedicated OIDC route/provider, strict current-voucher consent/contact/
expiry checks, truthful pending outcomes and canonical voucher batches. Companion
API `ola/rewards-essential-mail-authority-20261007` owns the narrow eligibility /
monotonic status-acknowledgement bridge. Scoped local source commits; default-off and undeployed.
567 focused web checks, 6 action checks, 2,252 Rewards boundary checks (Events
excluded), web TypeScript, current runner87 and packaging20 checks pass.
Final SQL passed fresh PG17 direct-owner47/19 skipped and exact staging-split66/0
skipped fixtures, including10 static checks in each run. Shared ownership/RLS/ACLs
remain unchanged. An earlier dedicated migration image built successfully but
its safe read-only staging gate refused the intentional split ownership. The
compatible seven-file build `dc74974f-f22c-4e9f-a090-1ac335063024` now succeeds;
its exact-image read-only staging preflight passed at22:57UTC without SQL writes.
The temporary audit job was removed. The user approved the exact staging-only
008/009 plan. Execution `accqui-rewards-essential-mail-staging-008-l7xqf`
committed008 and passed009 rollback acceptance at23:07UTC; five relations/four
routines, unchanged message aggregates and zero synthetic bindings were verified.
The completed one-shot job was removed; do not replay it. Runtime/private/
production gates stay separate. API passes83
synthetic authority/config/HTTP checks, whole-backend types and compilation.
Production web build and scoped lint pass; hosted/release validation remains gated.
Messaging008 is accepted in staging; production is unapproved and unapplied.
The authority bridge also has a source-only exact staging branch using the
existing fixed staging IAM identity, platform-staging SQL and staging API/tenant.
286 focused checks (217 original, 69 staging), web types and scoped lint pass.
Mail/outbox must be explicitly false for that branch; dispatcher/provider/scheduler
are unchanged. No candidate image or actual private connection/fixture acceptance
has run. The API build remains gated by its required excluded suites.

Next: immutable runtime candidates and private checks, then separate production
migration approval and controlled activation.
No Events, main/Careers sender, marketing, rent/points authority or second test.
See `docs/launch/rewards-essential-email-activation-2026-10-07.md` for exact
resources, hashes, completed receipts and exclusions.

Last updated: 8 October 2026 (founder-selected original layout with official logo only; older entries are historical)

This file is the durable starting point for developers and coding agents on any computer. GitHub synchronises code; these checked-in documents synchronise context. A chat transcript is useful history, but it is not the source of truth for architecture, ownership or release state.

## 7 October original-layout restoration — current, local only

Founder subsequently requested: "leave it as it is with just proper Accqui Logo".
Current branch is `ola/rewards-original-layout-logo-only-20261007`. Runtime,
tests and artwork are restored byte-identically to catalogue/branding source
`bcc83df`; the mobile simplification below is superseded, not a release candidate.
The corrected official SVG and opaque email PNG remain. Voucher layout, copy,
codes and agreed terms match that baseline; independent GCP catalogue work stays.
The unused mobile navigation helper introduced by the proposal is removed and
recoverable from Git. No push, deployment, live mutation or email resend occurred.
The unrelated untracked duplicate test remains untouched.
Restoration checks: 34 focused unit checks and 44 catalogue/brand boundary checks
pass, including real local Chromium phone/dark/print artwork checks. The initial
sandbox browser launch was denied; the approved unsandboxed rerun passed.
`git diff --exit-code bcc83df -- src tests public` and `git diff --check` pass.
This is exact baseline restoration, not a new full build or hosted acceptance.

## 7 October mobile simplicity continuation — superseded historical proposal

Founder requested cleaner phone layouts and less confusing copy. Continue on
`ola/rewards-mobile-simplicity-20261007`, based on catalogue integration `bcc83df`.
Public Rewards landing/list/detail, shared mobile navigation, issued portal
vouchers and the offer-vouchers HTML email are simplified. Original issued
codes/terms, ownership, mail idempotency, release flags, rent rules and GCP-only
catalogue reads are unchanged. Other 24 email templates remain byte-identical.
See `docs/audits/rewards-mobile-simplicity-2026-10-07.md` for scope and validation.
No push, deployment, live data mutation or email send/resend is included.
Final tested source is `e6f377b`: 2,367 unit tests, 2,292 Rewards tests, application
and e2e types, production Webpack build, 21 built-Next navigation/public-browser
checks, trust and diff checks pass. Lint has zero errors and 19 unchanged warnings.
An unrelated untracked duplicate test is preserved; build/type acceptance ran
from a separate clean checkout of that exact focused source commit. The
phone-header regression caught by the first browser run is corrected and retested.

## 7 October live catalogue and voucher-brand continuation — local only

Founder chose the GCP catalogue as the sole public/member source. Continue from
`ola/catalogue-single-source-20261007`, not a replay of the navigation tasks.
See `docs/audits/catalogue-single-source-2026-10-07.md` for ownership, source-key
contract, refresh behavior, official artwork evidence and release boundaries.
No cloud mutation, push, PR or deployment is included. Existing voucher terms
and codes remain unchanged; live template overrides need release-time review.
All three isolated workers are integrated/complete. Final web checks: 2,367
unit tests, 2,287 Rewards boundary tests, 20 built-Next browser checks,
application/e2e types, production Webpack build, trust and diff checks passed.
Lint has zero errors and 19 unchanged warnings. Companion backend source
`86cbc44` has 30 targeted checks plus backend types/build passing; hosted
database and provider delivery remain release-time checks.

## 7 October navigation-repair handoff — local only

`ola/navigation-fix-integration-20261007` integrates six isolated implementation
workstreams and one independent UI QA workstream. Tested source is `a1c0e9c`.
See `docs/audits/navigation-repair-2026-10-07.json` for exact commits, repaired
boundaries, commands, results and unresolved data/provider contracts. This entry
does not change or attest production authority; no push, PR or deployment occurred.

Final local checks: 2,362 unit tests, 2,249 Rewards boundary checks, 25 mocked
Careers checks, 26 Events transport-stub checks, 235 GCP contracts (two skipped),
18 actual-Next public browser checks, production Webpack build, types, trust and
diff checks passed. Lint has zero errors and 19 warnings in unchanged files.
Do not repeat completed workstreams. Refresh accepted main before release review;
resolve reviewed partner identity/lifecycle mapping and the missing recipients
continuation/ticket-delivery contracts, then run approved hosted acceptance.

## Repositories

| Product | Repository | Purpose |
| --- | --- | --- |
| Website and web portals | `nojendraola/accqui-talentos` | `accqui.com`, Supabase web identity, renter web experience, partner portal and admin |
| Mobile and Rewards service | `nojendraola/accqui-mobile` | Expo iOS/Android app and governed Rewards API backed by Cloud SQL |

The web Rewards work is on `feat/rewards-web-v1`, commit `a811c6a`, with draft PR #23. Its Netlify deploy preview is `https://deploy-preview-23--accqui.netlify.app`. Production is unchanged.

## Current state

- GCP web consolidation is implemented on `ola/gcp-platform-migration`. The
  immutable accepted image is deployed to Cloud Run service
  `accqui-web-production` in `europe-west2` and exposed through Firebase Hosting
  at `https://accqui-rewards-production.web.app`. Public-route, signed-out
  authorization and isolated signed-in portal smoke tests pass. The temporary
  smoke identity was deleted after verification.
- Website secrets are stored individually in Secret Manager and exposed only to
  the dedicated web runtime identity. The four web maintenance jobs exist in
  Cloud Scheduler with exact-audience OIDC authentication and remain paused
  while Netlify is authoritative, preventing duplicate work. A safe no-op
  scheduler invocation returned 200 against production.
- Production web readiness is monitored every minute from three regions with a
  critical alert policy. `accqui.com` now resolves to Firebase Hosting and
  `www.accqui.com` redirects to the apex; Firebase rewrites both to the accepted
  Cloud Run production service. Public, authorization and isolated same-domain
  sign-in checks passed after cutover.
- Netlify deploy `6aab4fad8da2e6e5492d99a2` is retained as rollback but no
  longer registers the four production schedules. The equivalent GCP OIDC jobs
  are enabled and all four returned 200 after handover. The existing private
  property-AI dispatcher remains on GCP project `theta-ember-502723-q0`; its
  pull secret was reconciled with the new web runtime and minute ticks returned
  to 200.
- Supabase Auth, Postgres and Storage still serve the website. They are not to be
  removed until identity export/linking, schema and object transfer, one-writer
  reconciliation and rollback all pass. Cloud SQL Rewards remains the only
  source of truth for balances and financial operations.
- PR #53 merged the completed data rehearsal evidence into `main`: two exact
  62-table/13,692-row Cloud SQL rehearsals, 302 imported-but-disabled staging
  identities and all 261 Storage objects reconciled byte-for-byte. The next
  branch is `ola/gcp-application-seams`. Its first server-side bearer verifier
  supports Supabase, exact-issuer dual mode and tenant-bound Identity Platform,
  while defaulting to Supabase so deployment alone moves no traffic.
- The isolated staging platform runtime now has a custom role containing only
  `firebaseauth.users.get`, required for revocation-aware token verification.
  An impersonated permission check confirmed user update/delete and tenant
  administration are denied. No production runtime received the role and the
  imported staging tenant remains disabled.
- PRs #56–#62 merged the first provider-neutral data seam and staging-only
  Cloud SQL waitlist runtime. The initial atomic function and the transactional
  welcome outbox migrations both passed rollback-only SQL acceptance on the
  isolated rehearsal database. The latest pre-migration backup is
  `1789681699805`; migration operations
  `1d44a490-7d7e-4bc3-beb2-40ac0000002d` and
  `1d2af4a4-11df-467f-a53b-3b5b0000002d` completed successfully. Cloud Build
  `59e332ca-e8c6-4dec-9708-fbcc821386ac` produced immutable image digest
  `sha256:5377a2470a99bb73ee0c86bd14e4dba3907f28e9cba606ef0aeb7e2f7b241f65`.
  Cloud Run execution `accqui-platform-waitlist-welcome-smoke-vx8th` then used
  the exact staging runtime IAM identity over the private subnet, proved
  execute-only access and legacy-function revocation, exercised four outcomes,
  replayed and completed durable transitions and retained zero synthetic rows.
  The one-off jobs and temporary source/migration-bucket grants were removed.
  Supabase remains the sole production writer and the Cloud SQL write gate
  remains off.
- PR #64 now contains the PII-safe waitlist shadow reconciliation. Backup
  `1789684977919` preceded final SQL operations
  `479f655a-203b-4df8-b1e5-13ee0000002d` and
  `b7d9d008-a08d-4487-8442-4d3a0000002d`. Exact commit
  `fb1e02b9309380cb6610426a18b78de5448442c4` was built as Cloud Build
  `e9a15bd0-d2d2-41f8-a31f-d3ea4bf79f4e`, digest
  `sha256:8166b587bb36228b40e3e851e337493c330818eed3155ac8d784694460169e50`.
  Read-only execution `accqui-platform-waitlist-reconcile-compare-mrczk`
  matched all 56 source and target rows with no row, field or duplicate-email
  differences. It used one-request atomic source snapshots, retained no stable
  row digests and logged only aggregate evidence. The target was already exact,
  so no apply-mode write ran. The temporary job, storage grants and migration
  secret grants were removed. Supabase remains authoritative, no deployment has
  Cloud SQL waitlist writes enabled, and financial/identity/rent/banking paths
  were untouched. Next: merge PR #64, move remaining waitlist access paths
  behind repository contracts, then run the observation window.
- Supabase exit discovery and the accepted shadow foundation are recorded in
  `docs/architecture/gcp-supabase-exit.md`. The read-only production inventory
  found 302 users, 62 public tables, 81 RLS policies and 261 private objects
  (about 180 MB). All 296 password identities use bcrypt `$2a$` cost 10; the 31
  Google identities require provider-subject-preserving import. The separate
  PostgreSQL 17 staging instance, three private GCS buckets, scoped service
  accounts and empty tenant-isolated Identity Platform namespace are now
  provisioned. Bootstrap rerun and configuration checks passed. No Supabase
  account, row or object was imported, and the Rewards database was not
  changed. A non-PII collision preflight compared all 302 Supabase accounts
  with the one project-level Identity Platform account and the empty staging
  tenant: UID, normalised-email and provider-subject collision counts are all
  zero. Operator impersonation is scoped directly to the two staging service
  accounts. The runtime identity passed private object create/read/delete and
  was denied bucket-IAM administration; the temporary object was removed. The
  on-demand Cloud SQL backup restored successfully into an isolated clone; the
  database and both IAM users were verified before the clone was removed. The
  retained backup can reproduce the test. A temporary Cloud Run Direct VPC job
  then connected over TLS as the runtime identity and returned
  `accqui_platform`. Cloud SQL Client and Instance User IAM bindings are
  conditioned to the staging instance; a bounded Rewards negative test did not
  establish a session. Both temporary jobs were deleted. Staging foundation
  acceptance is complete. Next: establish direct source export access and get
  separate approval for the founder-controlled identity rehearsal.
- PR #66 advances the production cutover without changing authority. The
  isolated production foundation passes least-privilege preflight and all 261
  private objects (185,232,055 bytes) match the Supabase baseline by checksum.
  Provider-neutral browser guards are implemented behind Supabase-default,
  exact-UID dual and Identity Platform modes. Community, recruitment and
  property now expose read-only Cloud SQL shadow adapters with explicit target
  gates and rollback-only SQL acceptance; Supabase remains the sole writer.
  The full local suite passes 1,110 unit tests, 44 GCP contract tests, strict
  TypeScript and scoped lint. None of the new domain SQL has been applied. Next:
  obtain approved direct source database access, build a clean transformed
  production shadow, apply the contracts there, and run row-level reconciliation
  before scheduling any production write freeze or authority switch.

- Dependency remediation is in PR #24, owned by Codex on
  `fix/rewards-web-dependency-vulnerabilities` (created before this team's
  branch naming convention was added). Application, property worker and
  dispatcher audits are clean; see [verification handoff](REWARDS_WEB_HANDOFF.md)
  for the passing CI evidence (899 unit tests, six dispatcher tests and 121
  Playwright tests, one existing skip). Maintainer review is next. Financial boundaries are unchanged.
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
  Gated behind `EVENTS_SURFACE_ENABLED="true"` (the surfaces exist) and, for sample
  data, `EVENTS_PREVIEW_ENABLED="true"` AND `NODE_ENV !== "production"`; the whole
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
- Partner-access migrations 0040–0042 are applied to Accqui Product Staging.
- Partner invitation migrations `20260912235408` (acceptance) and
  `20260913154605` (administrator provisioning/revocation plus profile-role
  protection) are applied and registered on Accqui Product Staging. RLS, RPC
  grants and an authenticated self-promotion rejection were verified live. Both
  invitation feature flags remain off; no invitation or membership was created.
- Cloud SQL migration 014 is applied to Rewards staging. API revision
  `accqui-rewards-api-staging-00017-gzm` serves the immutable reviewed image at
  100% traffic; health checks return 200 and both invitation endpoints fail closed
  with their feature-disabled 503 responses.
- Web deploy `6aa88bd934e74ca896295b51` serves the invitation-admin branch at
  `https://rewards-supabase-staging--accqui.netlify.app`. Live HTML and client
  bundle checks contain only the Product Staging Supabase project reference.
  Protected-route redirects pass and production remains on its unchanged
  `main` deployment. Both invitation switches remain false.
- The Supabase renter identity bridge is deployed to staging; existing Firebase mobile identities remain separate unless explicitly linked.
- Saved places passed live web persistence, cross-account isolation and hosted rollback. Only catalogue personalisation is enabled in staging; financial capabilities remain off. See `docs/architecture/rewards-web-v1.md` for exact revisions and cleanup evidence.
- Migration credential follow-up resolved: the one-off fixture runner omitted the whitespace trimming already present in the real migrator. A hosted read-only check authenticated successfully and confirmed migration records 1–13. No password reset or secret change was needed.
- Cloud SQL remains authoritative for points, offers, journeys, rent awards, redemptions and settlement.
- Partner/admin read-only access update is staging-deployed on `ola/rewards-partner-access`, draft PR #26 stacked on #25. Hosted demo business/financial metrics are removed. Own-assignment browser and deployed RLS checks passed; admin-positive count rendering still needs a live authorised-session check. Operational permissions remain unconnected and financial writes remain off.

## Start-of-task checklist

Invitation continuation: web PRs #29–#30 and API PRs #3–#4 implement default-off
acceptance plus super-admin-only readonly provisioning/revocation. The web admin
diff passed a complete Codex Security review with zero reportable findings. The
two Supabase migrations and Cloud SQL migration 014 are now applied to staging,
and both the API and web are deployed with both invitation flags off. The
two-user/two-business runtime matrix remains pending. Do not enable either
invitation flag or issue an invitation yet.

Latest partner continuation: `ola/partner-locations` / PR #27 is deployed to web
staging (source `75b31f0`). Location reads, safe error states and active navigation
are implemented. Enabled two-session browser acceptance and rollback passed;
partner location reads are enabled on API `00016-w9p`. Financial operations remain
off. Do not re-run older one-off fixture scripts without their cleanup and
credential-handling notes. See Rewards architecture for exact evidence.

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
