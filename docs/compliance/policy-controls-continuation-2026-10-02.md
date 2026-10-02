# Policy controls continuation — implemented locally, not a production release

Owner: Codex, with isolated, disjoint workers. Date: 2 October 2026.
Web branch: `codex/rewards-public-policies-v1`, accepted local implementation `43316b6`.
API branch: `codex/rewards-policy-controls-api-v1`, accepted local implementation `0d241b7`.
The earlier consent/policy receipts remain historical; this document records
the follow-up. No push, merge, hosted migration, IAM, email, payment, evidence
deletion, staging activation or production deployment occurred in this follow-up.

## Implemented

### Return navigation

The proxy removes any client-supplied preferences hint and supplies only a
bounded, sanitized hint for GET/HEAD onboarding navigation. The signed-out member
layout validates that exact hint before preserving it through sign-in. It does
not authorize access. Unsafe, ambiguous or external destinations fall back to
`/app`. Feature-off behavior and Careers cookie-refresh logic remain unchanged.
This fixes the direct signed-out preferences limitation in the previous receipt.
The normal authentication checks remain mandatory.

### Email opt-out and sender checks

The existing GCP outbox and all core direct/retry sender wrappers now check a
server-owned message classification. Essential requested-service/account/ticket
messages do not depend on promotional consent. Unreviewed templates fail closed
on Rewards. Legacy Careers behavior is preserved. The legacy admin raw-provider
sample/test action is refused entirely on Rewards or inconsistent product builds;
it cannot serve as an opt-in bypass.

Promotional dispatch requires exact enablement, completed policy review, a bound
approved document-set digest, GCP storage, a valid recipient-bound unsubscribe
link, current explicit recipient/member consent and suppression checks. It
rechecks opt-out after the permission lookup and on every provider retry. A queued
old grant or an admin boolean is never authority. Failed/unknown permission is
not a sent row and is not automatically resurrected.

**At the earlier checkpoint the permission reader was not yet wired.** Existing
members have no proven immutable verified-contact binding for a background
dispatcher, and `/member-consents/me` requires the member's own session. Do not
borrow a member session, link identities by email, or grant workers receipt-table
access. Setting `REWARDS_MARKETING_ENABLED=true` alone still cannot send.
Campaign callers must also supply trusted member context and generate the signed
unsubscribe URL before the background bridge can be accepted.

The new unsubscribe capability uses purpose/audience-bound AES-GCM encryption
and separate HKDF/HMAC keys; it does not expose an address as plain/base64 URL
data. GET/page render never mutates state. Explicit signed-out POST requires a
valid token and durable GCP read → write → confirming read before success. Errors
are generic, private/no-store and no-referrer; no address or token is echoed in
the response. HTML confirmation uses the official logo, modern paper/green/ink
styling and reduced-motion support. Invalid/storage-failed responses never claim
the preference changed. Support remains available without login.

### GCP marketing-only suppression migration

`infra/gcp/sql/messaging/004_marketing_suppression.sql` is **hosted-unapplied**.
SHA-256: `5539838861daae5e20f074c5c65ffcde1dae14789165aba6632855cef7b1d930`.

It adds a private FORCE-RLS marketing-only table and exactly two v1 runtime
functions. Runtime roles receive EXECUTE only, not direct table/helper access.
Private definer functions use qualified names and an empty search path. Only
the exact observed legacy reason `unsubscribe` ceases to block essential mail;
hard bounces, complaints and every unknown reason remain delivery blocks.
A later hard block can strengthen an old unsubscribe, never the reverse.

Apply after existing messaging migrations/ACL repair; rerunning 003 afterward
would revoke the new functions. Existing 001 migration approvals/runners must
NOT silently apply 004. An approved resource-bound migration registry/checksum
plan and target-instance preflight are required before any hosted application.
This migration touches the GCP messaging store only, not Careers/Supabase rows.

Configuration needed only after review and approved rollout:

```text
REWARDS_MARKETING_ENABLED=false
REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN=https://rewards.accqui.com
REWARDS_MARKETING_UNSUBSCRIBE_KEY=<server-only Secret Manager value; never commit>
REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256=<accepted exact manifest byte digest>
```

The key is canonical base64url for 32 bytes, kept server-only. No key was created
or configured. Tokens expire after at most 365 days; this is a capability TTL,
not a consent or retention period. Review key rotation and recovery for existing
links before sending. Decide consent/suppression retention separately.

### Rent evidence lifecycle

The paired API adds unapplied migration 028 and an exact-true, default-off,
API-only `REWARDS_EVIDENCE_LIFECYCLE_ENABLED` capability. A shared coordinator
covers upload settlement, twelve calendar months after the first final trusted
decision, per-record holds, generation-bound deletion claims and atomic audit
acknowledgment for both scheduler and account cleanup. The old day-count/name-only
executor was removed in source, not quiesced in hosted revisions. Unknown outcomes,
unsettled uploads, missing finality/generation and active overdue holds block purge.
No old upload timestamp is promoted into finality. Late account closure cannot
restore points/access. See the paired API runbook and machine-readable receipt.

## Latest local validation

| Check | Result / boundary |
| --- | --- |
| Web unit | 2,082 passed in 137 files |
| Web boundary | 877 passed in 54 files; mocked providers, not hosted proof |
| Backend default | 656 passed; no hosted opt-in suites |
| Consent/lifecycle PG17 | 20 passed with actual restricted API role; 259 grant checks |
| Marketing suppression PG17 | 8 passed with actual restricted runtime role; fresh cache-only tmpfs database |
| Browser policies | 28 desktop/Pixel 7 checks passed on task-owned localhost dev server; keyboard/axe/cookie/draft navigation |
| Web/application and e2e TypeScript | Passed |
| Backend TypeScript | Passed |
| Scoped lint | Passed; one pre-existing API unused-catch warning |
| Trust gate / whitespace | Passed |
| Web webpack build | Passed; local artifact only, not a deployed image |
| API/worker bundle | Passed; missing root Expo base warning without borrowed dependencies |

The sandbox initially blocked local backend HTTP sockets; unchanged tests passed
with localhost access. A local build stalled under restricted process access;
only that verified task-owned process was stopped. A retry waited for its build
lock to clear, then the webpack build succeeded with normal process access.
Five byte-identical generated ` 2` type files were moved, not deleted, to
`/private/tmp/accqui-generated-types-gCnmri`; no tracked user source was removed.
The paired API's temporary root dependency link was removed. Docker resources
were exact task-owned containers/networks with no persistent volume or real data.
The task-only browser build folder was moved to
`/private/tmp/accqui-policy-browser-artifacts-q0WKca`; the automatic temporary
tsconfig entries were reverted and standard generated types refreshed.

Logs: `/private/tmp/accqui-policy-web-unit-final-20261002.log`,
`/private/tmp/accqui-policy-web-boundary-accepted-20261002.log`,
`/private/tmp/accqui-policy-web-build-accepted-20261002.log`,
`/private/tmp/accqui-policy-browser-final-20261002.log`,
`/private/tmp/accqui-policy-controls-backend-final-sockets-20261002.log`.

## Remaining gates — do not claim complete or enable blindly

1. Publish only reviewed policies with exact page/manifest reconciliation, supplier
   arrangements and per-asset rights scope. Review flag remains true. Local tests
   are neither legal certification nor full accessibility certification.
2. Decide the separate consent receipt/suppression retention and erasure schedule.
3. Accept the now locally implemented trusted recipient/current-consent bridge
   in isolated staging and supply trusted campaign member/unsubscribe context
   before any promotional email. Existing legacy producers remain refused.
4. Accept the now locally implemented Super Admin hold workflow in staging.
   Individual statutory erasure assessment remains a separate workflow; the
   hold workspace does not erase documents or decide the legal request.
5. Reconcile historical/no-upload evidence without inventing a generation, absent
   object or final decision. Verify bucket metadata access, version/soft-delete
   and backup expiry; quiesce old hosted cleanup before any destructive activation.
6. Resolve the previously documented isolated session-cookie IAM checkpoint with
   narrow evidence/approval, not a broad project grant. Re-run hosted auth and
   enabled consent journeys only after its actual cause is resolved.
7. Approved additive staging migration/default-off immutable deployment, exact
   hosted acceptance and rollback, then separately scoped production release.

Careers, Property AI, move-in, banking, visits, Events financial authority, rent
earning economics and production data/traffic remain unchanged. PostgreSQL skill
guidance informed lock order, short transactions, RLS and bounded private grants;
Supabase guidance was used to preserve the separate legacy Careers boundary.

## Four-stream follow-up — local implementation, not activation

Four agents worked in distinct file scopes: private marketing permission
transport, hold repository/router, modern Super Admin hold workspace, and
historical reconciliation plus restricted PostgreSQL acceptance. Main integrated
runtime gates, current GCP identity lookup and admin navigation. Source changes
are frozen before combined validation; no hosted state was changed.

### Current recipient permission

The runtime sender now uses `src/lib/messaging/marketing-permission.ts`. The
private service call uses ADC, an exact same-service Cloud Run origin/audience
allowlist and a full Google OIDC token in application Authorization, separate
from ingress handling. Its five-second deadline covers token acquisition, HTTP
and bounded response streaming. It cannot carry cookies or member credentials,
follow redirects, cache a positive permission or target another route.

The paired API reads an existing member's exact UID under the account-closure
barrier, resolves that UID in the pinned Identity Platform tenant, rejects an
unverified/disabled/changed recipient and rechecks the current approved receipt
under the same member barrier. It does not resolve or link by email, create a
member, borrow a session or give a worker consent-table access. Network identity
I/O holds no SQL locks. Permission is current state, not an irrevocable send
lease. Suppression is still rechecked on each provider attempt.

`REWARDS_MARKETING_PERMISSION_ENABLED` remains off independently of the sender
flag. Enablement requires the reviewed exact consent manifest and a caller-pinned
private API configuration. No Identity Platform read privilege, invoker grant,
secret or hosted flag was created here. Legacy beta/heard campaign producers do
not supply trusted Rewards member and signed-unsubscribe context and therefore
remain refused on Rewards; Careers and Property workflows are not migrated.

### Record-specific hold workspace

`/admin/rewards/evidence-holds` is now part of the modern Daily workspace.
It supports a bounded authoritative register, active/overdue/released filters,
opaque reference search and record-specific place/review/explicit-release forms.
The exact current Super Admin session and operations grant are rechecked for
each action. Request UUIDs support unchanged retries after an unknown result;
untrusted prior action state is validated, bounded and never echoed raw.

Unavailable/off state is explicit: no invented queue or totals, document paths,
rent documents, erasure button or financial action. Review is not expiry. A
release changes only that hold and does not override another hold or delete
evidence. API migration 029 supplies immutable operator/review provenance and
is hosted-unapplied. Both web and API `REWARDS_EVIDENCE_HOLDS_ENABLED` flags remain
off; web also requires existing Super Admin operations configuration and API
requires the GCP lifecycle. No existing grants were broadened.

### Historical evidence preview

The backend now has a bounded, deterministic, read-only reconciliation preview.
Missing lifecycle, generation, trusted finality, inconsistent deadlines,
unresolved deletion claims and active overdue holds are blockers. Only opaque
IDs and aggregate findings leave the preview. It cannot backfill, delete or
infer finality from upload time. A clean preview is not activation authority.
Actual hosted object/finality reconciliation and early-erasure handling remain
release gates, not automatically completed by local code.

### Frozen combined validation receipt

| Check | Latest local result / limit |
| --- | --- |
| Web unit suite | 2,177 passed in 138 files |
| Web Rewards boundary suite | 962 passed in 57 files; injected providers, not hosted acceptance |
| Backend default suite | 810 passed; no hosted opt-in family activated |
| Actual restricted PostgreSQL 17 | 35 passed, 0 failed/skipped across fresh 001–029; 259 grant checks |
| Workspace browser | 66 passed; 51 intentional cross-project skips, not passes; localhost desktop/Pixel 7 |
| TypeScript | Backend, application and e2e checks passed |
| Lint / trust / whitespace | Passed; backend retains one unrelated existing API unused-catch warning |
| Web webpack build | Passed after the route-icon correction; local standalone artifact only |
| Backend bundle | API/worker and existing acceptance bundles pass; root Expo base warning, mobile unchanged |

The browser run caught the shell's positional icon list failing after adding
the hold route. It was replaced with a type-checked exact route-to-icon mapping.
The corrected browser run covers all 12 destinations, active navigation,
signed-out refusal, default-off holds, keyboard/focus, mobile overflow, reduced
motion and automated axe checks. It does not prove enabled hold mutations,
hosted Google/password authentication or complete accessibility compliance.
The web unit/boundary suites ran before this small mapping correction; corrected
application TypeScript, scoped lint and the complete workspace browser rerun
cover that follow-up. No unrelated full suite was repeated merely for activity.

Backend changes are saved locally as `0d241b7` on
`codex/rewards-policy-controls-api-v1`; no push or merge. Migration 029's exact
checksum is recorded in the paired backend receipt. PostgreSQL used only fresh
synthetic tmpfs data, removed its task-owned resources and never connected to
a hosted database. The final PG agent streamed its receipt rather than saving
a filesystem log; do not invent a log path or count an earlier 028-only run.

Logs: `/private/tmp/accqui-policy-controls-web-unit-integrated-20261002.log`,
`/private/tmp/accqui-policy-controls-web-boundary-integrated-20261002.log`,
`/private/tmp/accqui-policy-controls-workspace-browser-fixed-20261002.log`,
`/private/tmp/accqui-policy-controls-web-build-fixed-20261002.log`,
`/private/tmp/accqui-policy-controls-web-e2e-types-accepted-20261002.log`,
`/private/tmp/accqui-policy-controls-api-integrated-20261002.log`.

Setup corrections are not product evidence: the first browser runner was stopped
because its configured URL and default server port differed; the corrected run
uses explicit loopback ports. An initial e2e TypeScript command named a missing
config; the actual `tests/e2e/tsconfig.json` check passed. The icon-crash run was
stopped promptly and superseded by the exact fixed-source browser receipt.
No existing user server, data or source was removed.

Every new hosted feature remains default-off. The policy review flag remains
true; no messages, financial writes, evidence erasure, IAM or production traffic
were changed. Next work is the explicitly gated staging/owner review checklist
above, not another implementation of the same local streams.

## Release-preparation order — no hosted execution authorised

The next four workers have separate worktrees and write scopes. They add offline
policy-artifact verification, a pure resource-bound migration plan, a read-only
historical-evidence snapshot adapter and GET-only staging smoke tooling. These
tools do not approve policy content, apply migrations or activate a service.
Their validation receipts must be recorded after integration, not in advance.

The release owner must preserve this order:

1. Resolve owner decisions and review the actual policy copy, supplier arrangements
   and asset rights. A content digest binds bytes; it is not a legal review or a
   reviewer's signature. Keep `REWARDS_POLICIES_REQUIRE_REVIEW=true` until accepted.
2. Seal the exact three-purpose manifest and reviewed `/terms`, `/privacy` and
   `/legal/marketing` artifacts. No placeholder hash, guessed version or digest
   of unrelated source/HTML is evidence of the text a member accepted.
3. Read the exact approved staging resource inventory and migration registries.
   Rewards 027–029 belong to the Rewards database; messaging 004 belongs to its
   separate messaging store and follows its 001–003 ACL chain. A plan cannot
   silently migrate either database or accept unknown pending migrations.
4. Obtain separately scoped staging migration/deployment approval; use immutable
   image digests and keep the independent controls off initially. Resolve the
   isolated session-cookie checkpoint with narrow evidence, not a broad grant.
5. Run dark GET checks for public pages, signed-out protection and fail-closed
   defaults. This does not prove enabled consent saves, hold mutations, provider
   authentication or email delivery. A private service requires its own accepted
   invocation path; do not borrow a member's session to bypass it.
6. Under a separate synthetic-only acceptance plan, test Google/password sessions,
   onboarding assent, optional marketing withdrawal/replay, current-recipient
   refusal and hold place/review/release with actual restricted roles. Any mail
   delivery requires separate approved recipients and sending authority.
7. Run historical preview before any backfill or cleanup decision. Missing
   generation/finality remains a blocker. Quiesce old hosted cleanup, reconcile
   GCS metadata and verify soft-delete, versioning and backup expiry before any
   separately approved destructive activation. Preview can never authorize purge.
8. Retire the exact synthetic fixtures, restore every temporary flag, record
   rollback and zero-impact receipts, then seek a separately scoped production
   release. Local source commits do not grant production authority.

### Consent records and marketing opt-outs remain a separate decision

The twelve-month rent-evidence rule does not establish a consent-record or
suppression retention period. ICO guidance says to retain the minimum information
needed to respect marketing objections, rather than delete the opt-out and risk
re-contacting the person. Consent duration also depends on the context; it is not
a fixed universal period. See [ICO preference guidance](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/direct-marketing-guidance/respect-peoples-preferences/)
and [ICO consent management guidance](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/lawful-basis/consent/how-should-we-obtain-record-and-manage-consent/),
checked 2 October 2026. These sources inform the owner decision; they do not approve
an Accqui retention schedule or remove the need to assess an individual erasure
request. No period, automated erasure job or renewed marketing consent was set.

### Integrated release-preparation receipt

All four workers completed; their scoped changes are integrated locally. Web
source commits `c99dd48` and `32ce763` add the dark-smoke and manifest tools; API
`3c7003f` and `59597ba` add the read-only SQL scanner and pure migration planner.
Main added actual restricted PostgreSQL scanner coverage and corrected one strict
test index and one unused test-fixture binding. No dependency versions changed.

| Check | Result / limit |
| --- | --- |
| Web offline tool tests | 107 passed, 0 failed/skipped; manifest's 70 rechecked after lint correction |
| API focused checks | 96 passed, 0 failed/skipped; preflight's 17 rechecked after strict-type correction |
| Backend TypeScript | Passed after the test-fixture correction |
| Actual restricted PG17 | 38 passed, 0 failed/skipped; includes 3 new scanner checks and 259 grant checks |
| Changed-file lint / trust / whitespace | Passed; no new lint warnings |
| Dark-smoke default CLI | Plan only, zero network calls; hostedAcceptance false |
| Manifest default CLI | Expected exit 1: review required / missing explicit inputs; launchReady false |

The migration planner requires a separate trusted staging envelope; none was
provided from an approved hosted inventory. Its reviewed source pins are the
migration baselines, not a claim that an image from today's final source exists.
Updating those pins for a fresh candidate requires deliberate byte/evidence review.
Every plan forbids execution and still requires external approval.

The SQL scanner cannot independently attest finality from legacy status or an
editable lifecycle clock. It keeps all such histories unknown even when source
coverage is complete. Actual PG tests prove bounded coverage, latest scoped hold
reviews, no row changes, context cleanup and refusal of privileged/ungranted roles
or policy drift; they do not prove historical GCS generation/finality or cloud auth.

Logs: `/private/tmp/accqui-policy-release-web-focused-20261002.log`,
`/private/tmp/accqui-policy-release-api-focused-20261002.log`,
`/private/tmp/accqui-policy-manifest-lint-fixed-20261002.log` and
`/private/tmp/accqui-policy-release-preflight-types-fixed-20261002.log`.
PG receipt was streamed in main session `15166`, result chunk `0e774f`, not saved
as a log file. The first sandbox attempt refused local Docker image inspection;
the cache-only local-socket run then passed and removed its exact temporary
cluster/network. No old test server or user data was removed.

No whole UI suite/build was repeated for these offline/unwired additions. Earlier
full-suite, browser and build receipts remain valid historical evidence, not a
new immutable candidate. Policy review and new hosted controls remain unchanged.
No push, merge, hosted migration, IAM, email, payment, evidence purge or deployment
occurred. Remaining gates above are still open.

## Final-decision and owner-review continuation — four disjoint workers

The paired API's tested runtime source is `fe7ac37`; web owner-review tool source
is `c352a64`. These are local branches, not pushed, merged or deployed candidates.
Main integrated the PostgreSQL schema/repository/grants; four workers separately
covered scanner support, tests, the review bundle and read-only readiness checks.
PostgreSQL skill guidance informed short member-first transactions, FORCE RLS and
column-scoped receipt privileges. No commercial earning rules changed.

API **030** adds immutable trusted-processor final-decision receipts with IDs-only
INSERT, DB-owned status/processor/generation/UTC clocks and exact atomic lifecycle
projection. Claims/due require exact receipt parity and an undeleted submission.
The read-only scanner validates the guarded 030 contract before trusting a receipt.
Legacy/mismatching receipts remain unknown/blocked; no backfill or deletion was
performed. The old 027–029 planner intentionally refuses the new migration and
cannot reuse old approvals. See the paired API runbook/JSON for exact checksum.

`scripts/gcp/policy-owner-review-bundle.mjs` provides all eight existing policy
drafts and six sourced owner-review questions. It is offline, bounded, read-only
and emits JSON to stdout. Run with local Node 22:

```sh
node scripts/gcp/policy-owner-review-bundle.mjs
```

Three canonical consent-purpose artifact proposals have deterministic UTF-8
serialization and **DRAFT** hashes. These are not the current published page
bytes, an approved manifest, legal certification or publication parity evidence.
The tool cannot clear review or enable a feature. Existing modern UI and published
assent links are unchanged. Consent/suppression retention is still undecided.

Final validation: **74** new owner-bundle tests and **222** API focused tests passed;
fresh restricted-role PG17 **47** checks (41 policy/hold/scanner + 6 permission)
and **278** privilege checks passed; all zero failures/skips. Backend TypeScript,
changed-file lint, trust and whitespace checks pass. API/worker/acceptance bundles
built with the pre-existing missing root Expo base warning; mobile unchanged.
No UI runtime was edited, so earlier browser/full-suite results stay historical.
Exact test-only tmpfs cluster/network and temporary dependency link were removed.

Logs: `/private/tmp/accqui-policy-owner-review-20261002.log`,
`/private/tmp/accqui-policy-finality-focused-final-20261002.log`,
`/private/tmp/accqui-policy-finality-postgres-final-20261002.log`.

The read-only sidecar could not establish current cloud state because local
credential-database access was blocked before cloud inventory. The documented
isolated session-cookie IAM checkpoint remains unresolved; its tenant/project
troubleshooter difference is not permission to expand IAM. No login attempt,
tenant enablement or new role grant occurred. Current old-executor quiescence,
scheduler/revision/in-flight activity, actual GCS generation/finality and backup
behavior need separate deployment evidence. Source changes are not that evidence.

All new controls remain default-off and policy review remains required. No push,
merge, hosted migration/deployment, payment, real email or evidence deletion.
Careers, Property AI, move-in, visits and banking are unchanged. Remaining gates
above are not waived by the new local provenance and review tools.

## Remaining-build audit and readable review — local follow-up

Four disjoint workers completed: whole Rewards build-gap audit, promotional
producer audit, offline HTML review renderer, and separate 027–030 planner
tests. Main implemented the planner, reviewed/integrated the scoped outputs,
corrected one explicit test-fixture type, and verified the local HTML. No prior
feature, UI suite or PostgreSQL chain was rebuilt/repeated for activity.

The current source audit is
`docs/launch/rewards-v1-remaining-build-2026-10-02.md`. Existing Daily workspace
and Club implementations are ancestors of these integration branches, not
missing screens. The core rent → confirmed points → standard zero-point Club
activation → business confirmation/reporting paths exist. Source supports three
member actions from the rewards list or four via a business page; genuine
hosted-browser acceptance remains unverified.

Specific missing capabilities are individual early-erasure assessment/execution
and in-product human rent-challenge/evidence-access tools. Renter-centred distance
filtering and a unified Super Admin Club projection are bounded extensions.
Sponsored/prepaid rent support and signed native wallet passes need separate
scope/inventory reconciliation; referral awards, subscriptions/ads and mobile
remain deferred. This audit is not runtime inventory or launch approval.

`docs/compliance/rewards-promotional-producer-gap-2026-10-02.md` traces the exact
legacy promotional callers. They lack trusted recipient/member context and
signed unsubscribe wiring. It also identifies inner-send refusal retry handling
and reviewed template/provider policy as future promotional follow-ups. Keep
them off and outside Rewards; do not convert Careers/community/beta producers.
Essential account/ticket delivery is independent, so these campaign gaps are not
missing core-v1 essential-mail wiring. Existing permission/suppression/opt-out
controls must be reused rather than rebuilt.

`scripts/gcp/policy-owner-review-html.mjs` renders the eight existing drafts and
six unchanged owner questions offline, with the exact official logo, document
and section navigation, browser Find, strict escaping and draft status. It
performs no network/storage/configuration write and cannot approve content.
Run `node scripts/gcp/policy-owner-review-html.mjs` with Node 22; output is HTML
on stdout only. The local reading artifact is
`/Users/ola/Documents/Codex/2026-09-04/you/outputs/accqui-policy-owner-review-2026-10-02.html`.
It is not accepted page bytes or an approved manifest. Opening was queued in
Codex; no claim is made that the panel was visibly foregrounded.

Integrated renderer source `94306f0`: **79** focused Node tests passed, zero
failures/skips; changed-file ESLint, trust lexicon and whitespace passed. A
task-only cached headless browser inspected the generated local HTML at desktop
1440×1000 and phone 390×844: all eight documents present, no horizontal overflow,
all links local, first keyboard focus is the skip link. Screenshots were visually
inspected. This is bounded local review-artifact QA, not hosted/full accessibility
acceptance. Initial browser launch was sandbox-refused; the approved local-only
retry passed and closed its own browser. No server or cloud call was required.

The paired API separately implements plan-only `rewards-027-030`, source
`689ce95`, reviewed runtime pin `8cb446e`. Its 16 tests plus 18 older-planner
regressions pass; backend TypeScript and scoped ESLint pass after the bounded
test type correction. The old planner still refuses 030. No new immutable image
or trusted cloud inventory exists, every result forbids execution and requires
external approval. See API receipt `separateFinalityPreparation`.

All commits are local. No push/PR, merge, hosted migration, IAM, email, charge,
evidence deletion, feature activation or production/staging deployment occurred.
Review and new hosted controls remain unchanged. Next steps are the concrete
missing workflows and exact owner/hosted acceptance gates, not another audit or
reimplementation of the completed rent, Daily or consent modules.
