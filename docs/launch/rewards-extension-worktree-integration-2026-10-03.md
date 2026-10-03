# Rewards extension integration — 3 October 2026

## Latest campaign increment — integrated locally, not deployed

Five disjoint workstreams completed this wave: durable campaign storage,
deadline-aware award execution, saved admin/member screens, combined real
PostgreSQL QA, and read-only release/dependency audit. The integration owner
assembled reviewed commits without rebuilding the existing ledger, attribution,
Daily workspace, Club, consent/outbox, radius discovery or wallet generators.

Web source `14eeca5`: **1,637 Rewards tests passed across 86 files**, strict
TypeScript and scoped Next lint/trust/whitespace checks passed; a clean GCP
Rewards-selected production build passed. Responsive checks used cached offline
Chromium at 320/390/768/1440px, not hosted login or physical wallet devices.

API source `6816b826d5fb43690c7b8365a8402d88d9653475`: **1,370 backend tests
passed**, whole-backend strict TypeScript, scoped recommended TypeScript lint
and API/worker/acceptance bundles passed. Five integrated real local PostgreSQL
checks passed over schema 001–039, with FORCE RLS and the actual non-owner role.
The generic Node suite does not run the separate opt-in PostgreSQL acceptance.

Super Admin can configure immutable campaign versions from an existing approved
earning rule, with explicit start, signup cutoff and **one shared later completion
cutoff**. First attribution enrolls atomically; replays cannot backfill enrollment
or change rewards. Members see their own authoritative progress. Pausing stops
new enrollment, not completion rights. Qualification requires trusted verified
rent and business-honoured redemption clocks before the shared cutoff.

Award SQL rechecks the original terms and qualification inside settlement, using
the existing funded ledger and exactly-once family. The private campaign executor
accepts only a pair/request UUID and remains off without reviewed current finance
approval and person-risk providers. Publication is not funding or an award.
Automatic async award triggering remains unwired, not presented as complete.

Next source review stack: existing API #51 / web #158, accumulated extension
foundation, then the narrow campaign increment. The foundation incorporates
API #50 / web #157; do not merge or rebuild them separately. New draft PRs and
web merge tips must carry `[skip netlify]`; current checks at each final head
and shared authentication/Events review are required before consolidation.
The cumulative foundation is not a campaign-only diff.

Remaining live gates: secure wallet issuer setup and physical devices; campaign
owner/consent policy; current referral approval/risk providers and automatic
trigger identity; Super Admin-selected values/caps/funded pool; hosted auth and
isolation; reviewed exact migrations and controlled rollout. No cloud changes,
live awards, real emails or native passes were made in this wave.

## Authority and scope

Local implementation requested by Ola: finish remaining Rewards functionality,
including radius discovery, Super Admin Club activity, promotional campaigns,
native wallet passes and referral awards, using disjoint agent worktrees and
integrating existing code instead of rebuilding it. Six agents were used. This
is not permission to deploy cloud resources, send real email, issue real passes,
or fund or credit points. The later request authorises worktrees and source
consolidation; new PRs are preparation only until the complete stack passes
current review and CI. Do not bypass deployment-skip or merge gates.

Production, Careers, Property AI/move-in, visits, open banking, banking and
Events are unchanged. GCP Rewards identity remains the integration boundary.
The modern approved workspace, official logo and existing membership card are
reused. Historic WORKSTREAMS rows are not current production assertions.

Integration checkouts:

- Web: `work/accqui-public-policies-v1`, branch `codex/rewards-public-policies-v1`,
  original accepted local baseline `68095bd`.
- API: `work/accqui-policy-controls-api-v1`, branch
  `codex/rewards-policy-controls-api-v1`, original baseline `bed0fd4`.
- Clean credential-free web build: `work/accqui-rewards-integrated-build-20261003`,
  accepted source `61a2bb8` before documentation-only updates.

No whole worker branch was merged blindly. The integration owner reviewed and
cherry-picked scoped commits and retained existing user changes.

## What is built versus what still needs activation

| Feature | Reused foundation / new local implementation | Remaining before live use |
| --- | --- | --- |
| Radius discovery | Existing signed-in catalogue and real business locations; opt-in geolocation, bounded radius/distance filters, honest permission/no-coordinate states | Validate actual published business coordinates and hosted browser permission flows; separately enable GCP-only selector. No background location or stored browser coordinate history |
| Super Admin Club activity | Existing Daily workspace and Club data; one read-only summary/activity view with existing membership, rent, redemption and business-honour projections | Apply reviewed narrow RLS/grant migration 033 only with approval; verify live exact-UID staff authority, isolation and data freshness. Self-reported spend bands are not verified turnover |
| Campaigns | Existing GCP email outbox, consent and suppression; draft/preview/explicit gated queue, service-authenticated exact-member contact lookup | Reviewed policy manifest, retention decision, audience/volume approval, provider acceptance and hosted outbox checks. Draft/preview is not send or delivery |
| Referral rules | Existing attribution and qualification; versioned null/default-off values, preview and Super Admin rules screen | Actual commercial amounts/caps/budget still unapproved; preview reports engine unavailable |
| Referral credits | Separate unmounted atomic family executor and migration 035, existing append-only ledger/reservation/settlement reused | Approved referral-capable policy/parser and exact policy attestation, trusted finance/distinct-person adapter, funded pool, commercial caps and separately reviewed execution route/rollout. No signup/referral points are being awarded |
| Native wallets | Existing ledger/member card; read-only card preview, real offline Apple CMS/ZIP and Google signed Save-JWT adapters; encrypted publisher/single-use exchange, Apple registration/update domain, bounded Google PATCH/deactivation and explicit unconfigured revocation policy | Real issuer/key setup; public HTTPS/PassKit composition and redacted transport, Apple push dispatch, lifecycle scheduling and uncertain-delivery recovery, name-only projection versioning, retention decision and actual physical-device acceptance. The update domain is not mounted or activated; preview is not a wallet pass |
| Privacy and rent challenges | Existing trusted evidence-finality/retention and individual request/challenge state; member and Super Admin case screens/routes, transactional staff check | Reviewed additive 031/032 rollout and hosted auth/isolation acceptance; case approval does not itself erase evidence, override rent verification or change a ledger |

New runtime selectors are default-off and fail closed. A feature flag alone is
not funding approval, a policy review receipt, merchant honour or wallet issuer
approval. Existing priced redemption and historical stand-voucher terms remain
separate; the verified-rent gate and original-terms cutoff are preserved.

## Verification already completed

- Web source `61a2bb8`: all 1,469 tests in the 80-file Rewards suite passed.
  Offline browser coverage includes keyboard, small viewports and contrast;
  pagination contrast was corrected. These are local mocked-browser tests,
  not hosted sign-in or a real geolocation acceptance claim.
- Web extra discovery-config/marketing-permission tests: 94 passed; strict
  TypeScript, scoped lint, trust lexicon and diff checks passed.
- Clean production web build at `61a2bb8` passed with GCP Rewards identity
  selection and new feature gates off; 82 static pages were generated. No
  credentials or cloud deployment were used. Google Fonts needed permitted
  public network access during this build.
- API individual synthetic PG17 proofs: privacy 28, rent challenges 12,
  Club 11, wallet snapshot 11, referral rules 9, wallet profile deadlines 4
  and separate referral executor 17. These are task-owned local fixtures,
  not applied hosted migrations or evidence of a funded production award.
- Privacy guard unit/schema checks: 68 passed. Updated referral executor unit
  checks: 11 passed; external approval/preflight waits are bounded and late
  results cannot start a write. Native wallet offline generation/updates: 48
  passed; actual new update-store PG17 checks: 8 passed.
- API source `ec4e80c`: full Node suite 1,229 passed, strict backend TypeScript,
  scoped ESLint, diff checks and API/worker/acceptance-runner bundle build
  passed. Opt-in PostgreSQL suites are not executed by this generic command;
  the genuine local PG evidence is separate. Combined 001..036 schema/grant
  and genuine schema-only restore proof: 9/9 PG17 checks passed against
  immutable source `ec4e80c`; task-owned disposable resources were removed.
  The combined test and full API reference are integrated at `4fd442d`,
  `backend/docs/rewards-extension-api.md`. These checks do not constitute
  hosted identity or production acceptance.

## Worktree method for Ola and another developer

1. One integration owner keeps a stable accepted baseline and owns shared
   routing/configuration/contracts. First inspect existing implementation and
   tests; a missing flag or hosted setup is not missing application code.
2. One worktree/branch per bounded feature, with explicit file ownership and
   dependency contracts. Keep secrets and real data outside every worktree.
3. Workers add the smallest complete feature plus tests and a status record.
   They do not merge main repeatedly, touch another stream's files or deploy.
4. Integration owner cherry-picks reviewed commits in dependency order. Resolve
   shared wiring centrally and test the combined tree, not just each branch.
5. Freeze the combined source SHA after QA. Review PRs, then merge only with
   authorization. Build immutable candidates from the accepted main SHA.
6. Use a separate approved isolated GCP staging rollout, synthetic acceptance,
   cleanup and rollback proof. Production requires its own reviewed approval.

Keep the workstream ledger current: `not built`, `implemented locally`,
`integrated`, `tested locally`, `staging accepted` and `production accepted`
are different statuses. A completed implementation must not be recreated to
solve an issuer, credential, policy or deployment gate.

## Minimum next activation sequence

Review the two locally verified integration branches; resolve policy and wallet retention plus
referral commercial questions; approve exact isolated staging resources and
additive migrations; run real identity/member/business/consent/device tests;
retire fixtures and confirm rollback; only then prepare an explicit production
rollout with immutable images and independent gates. Do not reuse historic
production approvals for new migrations 031–036 or new authority.

## Four-gate continuation — local integration, not activation

This section supersedes the earlier table's **unmounted** status for the new
transport/controlled-execution route reservations. The actual production
providers are still unavailable. Existing implementations and accepted receipts
were reused rather than recreated; local-only 037 is new and not approved for a
hosted runner. Careers, Property, Events and real account/ledger authority were
not changed.

Integrated web source `9d9d688` adds the member-authenticated, same-origin
Apple/Google exchange handler and offline campaign owner-evidence reconciliation.
The browser uses a revocation-checked GCP session and the existing private API
transport, never an issuer key or privileged database connection. Cross-product
wallet links return 404 rather than forwarding a sensitive URL. HEAD/prefetch,
foreign origins, upstream redirects and unbounded artifacts refuse. Issuing a
real pass still requires the independently configured private API domain.

API commits `6395f9a`, `3de5bdd`, `f9ff7de`, `e98ead4`, `b28987e`, `51af0b4`
and `88639ef` integrate the completed scoped workers. The central routing has
independent API-only exact-true selectors for referral execution, PassKit HTTP
and authenticated wallet exchange. The exchange mounts before wallet-card's
terminal 404; referral execution owns its 1 KiB parser; PassKit does not use
browser Firebase authentication. Unsupported enablement fails startup before
database, artifact, secret or provider construction. The production composition
returns no trusted execution/issuer ports; it does **not** turn an environment
flag or test fixture into an approval provider.

| Requested launch area | Implemented and tested locally | Still required for completion |
| --- | --- | --- |
| Referrals | Independently pinned approval manifest, bounded live-approval/person-risk adapter, existing atomic family executor, Super Admin route reservation and default-off guards | Actual points/caps/funded budget; real current approval/revocation and person-risk authorities; reviewed production composition and funded acceptance. Signup awards remain unapproved |
| Native wallets | Authenticated web exchange, HTTPS/protocol adapters, certificate-bound Apple APNs adapter, encrypted update state and durable projection/dispatch/recovery coordinator | Real Apple/Google issuer setup and secure signing/mTLS ports; trusted ingress and path-log redaction; a coherent versioned profile+ledger source; closure-gap replay; approved revocation retention; exact-pass operational quiescence/recovery; real installed-device acceptance |
| Campaigns | Existing draft/preview/consent/suppression/outbox reused; owner-decision/policy-page/production-template evidence checker | Actual owner review, supplier/asset/audience decisions and separate retention schedules; independently captured published-page parity; current authority/revocation and hosted consent/outbox acceptance. `REWARDS_POLICIES_REQUIRE_REVIEW` is still true |
| Hosted auth/schema/rollout | Exact resource/source/digest-bound non-executable planner and runbook, explicit all-new-flags-off requirement | Fresh GCP sign-in, actual metadata/registry/IAM inventory, reviewed missing migration/grant set, hosted tenant/session/isolation and rollback evidence, then separately approved controlled rollout |

The planner pins 001–036, proposes only missing 027–036, preserves capabilities,
probe and rollback assertions, and always reports execution forbidden. It now
requires the three new execution selectors to be explicitly false. It refuses
unknown 037 rather than silently dropping it or running a whole migration chain.
Messaging 004 is a separate resource/registry/review. New 037's source exists
locally only: no hosted schema readiness can be inferred from its local tests.

Verification for this continuation:

- All **1,495** tests across **81** Rewards web files passed, with network-blocked
  cached Chromium for local browser checks. The first sandbox run could not
  launch Chromium; unchanged tests passed with local browser permission.
- Web strict TypeScript, banned lexicon and whitespace checks pass. A clean,
  credential-free `next build --webpack` at `9d9d688` with the Rewards/GCP
  selectors and all features off passed and generated 82 static pages. The
  cached dependency symlink is not supported by Turbopack's filesystem root;
  webpack was used without changing source or installing dependencies.
- Campaign evidence tool: 56 new offline Node tests and 3 real production
  template tests passed here; the worker also reused 144 existing policy checks.
  A matching tool result is never legal/owner approval or a send permit.
- Wallet lifecycle: 6 focused units and **11 actual restricted-role PG17** tests
  passed; this integration reran the 11 PostgreSQL checks. Names/profile changes,
  claims/restarts, closure, exact accepted/not-sent recovery and wrong-member
  isolation are covered. Synthetic provider/source/barrier doubles are not
  issuer, operational quiescence or physical-device evidence. The test removed
  its own disposable container/network and discarded tmpfs data.
- Apple APNs: 46 focused/new-and-existing checks passed in its worker; referral
  authority/executor: 27 focused checks plus 4 real local restricted-role PG
  checks passed in its worker; HTTP adapter: 15 local checks passed. These are
  preserved scoped receipts, not hosted delivery or funded awards.
- Central runtime routing: 33 focused checks passed. Full integrated backend
  Node suite, strict application/backend TypeScript and API/worker/acceptance
  bundles pass after integration. Opt-in PG families are separate, not counted
  as executed by the generic suite. The full typecheck found a synthetic HTTP/2
  test callback declaration mismatch; its server stream annotation was fixed,
  with no production behavior change.
- A completed immutable web exchange security diff scan covers
  `86942300d071f703dfd6f6e9684dee6e901bfa14..26ebafbbce11980c3add665d4eb13b4ece7384ab`.
  It reported no findings in that narrow changed-source scope. It does not cover
  hosted configuration, the later API patches, issuer credentials or devices.

Current GCP state is **unverified**, not assumed unchanged or approved. The
read-only inventory stopped at expired authentication and was changed to fail
fast; it will not be repeatedly retried without fresh sign-in. Use the visible
Codex terminal for `gcloud auth login` and complete the browser flow; do not send
OAuth codes/passwords in chat. No secrets or real user data were read by the new
feature workers.

Resume from these integrated commits and the specific missing gates above.
Do not rebuild baseline discovery, Club screens, consent/outbox, ledger or
wallet generators. Do not use legacy approval wording to approve new commercial
values, wallets, campaign policy or hosted migrations.

Final local API source receipt: `33177e3` (routing at `88639ef`, rollout guards
at `11b0c7d`, followed by synthetic-test-only type corrections). All 22 changed
backend TypeScript files passed cached recommended lint with zero errors; the
one existing unrelated unused-catch warning at `api.ts:1408` was preserved.
Whole backend strict TypeScript and the 10 affected referral-authority tests
passed after those corrections. Web source is unchanged from tested `9d9d688`;
subsequent web commits contain this integration/ownership documentation only.

### Referral scheduling decision — 3 October 2026

The founder confirmed Super Admin-configured campaign amounts, caps and funded
budget, with signup closing before a **single extended completion deadline for
everyone in the campaign**. Friends can finish rent verification and their first
business-confirmed redemption during this grace period; it is not measured from
each signup. Actual dates/values remain Super Admin inputs. See
`docs/DECISIONS.md` for the accepted boundaries.

Do not mistake an existing rule's immediate `effective_at`, approval validity or
campaign fund dates for this enrollment/grace contract. The next scoped referral
increment must add version-bound enrollment, both deadlines, member-facing
progress and boundary/replay tests while retaining the existing trusted executor
and ledger. Funding/approval must cover execution during grace. This entry is
documentation only; no new runtime, schema or cloud activation has occurred.

### Referral timing implementation receipt — local only

API commit `af0fcd3` adds the pure `referral-campaign-timing.ts` contract and
its scoped contract document. Explicit canonical UTC instants must satisfy
`startsAt < signupClosesAt < completionClosesAt`; signup and qualification cutoffs
exclude the closing instant. Enrollment plans copy/freeze campaign and rule
versions, economics and the shared completion date. Timing progress never sets
`awardPermitted` true. Existing lifetime qualification semantics are preserved;
this increment does not invent a post-invitation purchase requirement.

Verification: all 13 new timing cases and 5 existing rule-parser cases passed.
The broader referral unit/HTTP run passed 68 tests; the 5 opt-in PostgreSQL suites
were not run. The sandbox initially refused localhost listening; unchanged HTTP
tests passed with approved local execution and a cleared credential environment.
Whole-backend strict TypeScript, scoped recommended TypeScript lint and whitespace
checks passed. No schema changed, so no new database acceptance is claimed.

The current 035 executor still insists on the latest rule. A pure frozen plan
does not solve that commit-time rule check or persist enrollment. Required next:
review an additive schema, persist attribution-bound campaign enrollment under
trusted member/database-clock barriers, connect Super Admin schedule controls
and member progress, then update independent approval/executor/SQL checks together
and prove actual restricted-role database replay/concurrency/rollback. Funding
and approval must cover awards during grace; the grace date extends neither
automatically. Do not reuse 027–036 migration approvals for this new integration.

Final API timing source `4bfe582` aligns the real-year lower bound with web input
validation; its 13 timing checks and broader 68-test referral run pass. Backend
strict TypeScript, scoped lint and whitespace checks pass on this source.

Web worker `56e6930` is integrated as `5c7b12d`. The existing referral-rules
workspace now mounts a separate **Draft campaign timing** section outside its
two existing backend forms. Inputs start blank, require explicit UTC, normalize
to canonical millisecond instants, and show signup close, shared completion
close and exact grace length. Editing any value clears the old preview. There
is no save/schedule button, network request, localStorage, endpoint or runtime
flag added by this planner. Saved amount/cap rule payloads are unchanged.

The integrated focused web run passed **189 tests across six files**, including
both new files and existing rule/actions/transport/UI regressions. Browser
fixtures are offline static rendering plus separately tested handlers, at
320/390/768/1440px with all requests blocked; this is not hydration or hosted
authentication acceptance. Whole-web strict TypeScript, scoped lint, banned
lexicon and whitespace checks passed. A clean credential-free Rewards/GCP
`next build --webpack` at exact web source `5c7b12d` passed with 82 generated
static pages. The build-only checkout reused cached dependencies; no installation,
credentials, cloud deployment or authority changes were involved.

### Persisted campaign integration and parallel source QA

The historical draft-only timing entries above have been superseded locally by
the persisted campaign increment in web source `40e9130` and API source
`69d0b80`. Immutable enrollment, shared campaign deadlines, pause, own-member
progress and independently guarded execution are implemented behind default-off
selectors. API candidate migrations 038/039 are **not hosted approvals**.

Web source `40e9130` passed **1,653 Rewards tests in 86 files**, application and
e2e TypeScript and a fresh credential-free/default-off GCP production build.
Its campaign retry state stays locked after an uncertain committed mutation;
paused creation replay accepts only matching immutable terms; list transport
enforces 200 records and 256 KiB response bounds. The Events refund-policy test
now checks the actual policy link and statutory-rights copy, not obsolete exact
copy. This is a test correction, not a payment behavior change.

API source `69d0b80` passed **1,436 synthetic backend tests**, strict TypeScript,
43 source/cloud-contract checks and API/worker/acceptance bundles. Actual
campaign PostgreSQL acceptance separately passed five checks in an owned
disposable cluster with cleanup. Disposable CI role prerequisites are fixed
without changes to accepted migrations or production grants. Independent
agents separately passed seven workspace and 17 referral PostgreSQL fixture
checks, preserving grants and rollback assertions. Stacked-CI readiness found
that backend #53 requires base-branch ancestry consolidation before fresh CI;
earlier remote-head receipts are not final acceptance. Both main branches are
unprotected, so the integration owner must explicitly enforce every check.

The existing source-only draft stack remains API #51 → #52 → #53 and web
#158 → #159 → #160. No duplicate review or rebuilding is needed. Hold main
until fresh full CI, cumulative review and hosting suppression are verified;
mark every web merge `[skip netlify]`, never `[skip ci]`. Real approval/risk
providers, automatic award-trigger wiring, funding/consent, hosted auth and
wallet issuer/device acceptance remain independent live-release gates.
