# Renter club — release evidence and remaining gates

## Status

Implementation and local validation, not a production release. No production
configuration, migration, traffic, catalogue record or ledger was changed by
this work. Careers and the paused product areas are outside this release.

Integration branches:

- Web: `codex/rewards-renter-club-v1`, based on `e216755` (workspace PR #157).
- API: `codex/rewards-renter-club-api-v1`, based on `8c2f649` (workspace PR #50).

The combined branches include that existing workspace. Do not build a duplicate
dashboard or merge the old web PR on the basis of its cancelled CI job. PR #157
hit its 20-minute job timeout; the new workflow keeps all gates and permits a
bounded 35-minute cold-cache run. Old API checks do not certify new migrations.

## What is connected

- Existing GCP account/session, catalogue, automated evidence and ledger remain
  authoritative. A raw upload is not acceptance and a browser balance is never
  authority.
- Verified renters use standard offers without a points cost or minimum
  balance. Returning users open an offer, tap Redeem, then confirm staff are
  ready. Published terms, capacity, per-member limits and the server clock still
  apply. Replays reuse the original activation and consume no extra capacity.
- Priced rewards remain a separate funded ledger flow and now enforce verified
  rent under the controlled club capability, including staff validation.
- The membership card uses the real member profile, membership reference and
  ledger overview. It is not a payment credential, scanner credential or an
  implemented Apple/Google Wallet pass.
- Partners see customer activations separately from business-confirmed honoured
  benefits, unique members, repeat members and optional customer-declared spend
  bands. The rolling 30-day summary is not extrapolated from the latest 100 rows.
  Rent evidence, contact details and member identities are not returned.
- Referral sharing and explicit attribution are implemented. No welcome or
  referral points, cap, funding, contact import or automatic invitation is enabled.
- Mobile navigation retains four primary destinations (Home, Discover, Rewards,
  Rent). Enabled local-offer history and referrals remain in the shared menu;
  disabled features never become links. Failed profile/balance reads display a
  generic member label and unknown balance, not sample points or a shell crash.
- Already-issued owned stand vouchers keep their original terms, using the
  fixed server boundary `2026-09-30T20:00:08.000Z`. Invalid/missing issue times
  do not grant that exception. New vouchers require verified rent.
- The approved lifetime-ceiling removal is tied to the club rollout. One point
  per whole eligible verified GBP, the 1,500 monthly cap, one award/month,
  immediate confirmation and funded-pool checks remain. Historical ledger
  entries are untouched; removing the ceiling does not top up the pool.

## Local evidence

Results are synthetic/local unless explicitly marked public read-only:

| Check | Evidence | Does not prove |
| --- | --- | --- |
| Web unit suite | 1,816 passing tests in 131 files | Hosted identities or production fulfilment |
| Rewards boundary suite | 517 passing tests in 43 files | A live GCP request or merchant applying an offer |
| API unit suite | 398 passing tests, including 17 installed-package UUID compatibility cases | Real PostgreSQL where suites require opt-in |
| Full-schema PostgreSQL 17 | 59 passing club/full-schema referral/HTTP/contract tests; non-superuser migration/grants, isolation, replay, no club/referral ledger writes, lifetime-cap removal and funded-budget checks; 212 grant checks on each of four fixture databases | Cloud SQL operator permissions or a deployed migration |
| Desktop/mobile browser components | 14 passing fixture tests; 2 optional local-server cases skipped; real menu/component interaction and CSS with all fixture HTTP intercepted locally | Hosted login, document processing or financial acceptance |
| Static/build checks | App/backend and E2E TypeScript, ESLint, trust gate, API bundle and Next production build pass | Exact pushed-SHA CI or Cloud Run acceptance |
| Standalone output inventory | No forbidden Rewards Supabase configuration in executable output | Whole-platform/Careers migration or live runtime-secret inventory |
| Production catalogue | Public read-only GETs returned 16 partners and 22 zero-cost/standard offers | Valid commercial attestations, eligible member redemption or funding balance |

Lint has 23 existing warnings and no errors. No validation gate has been
suppressed. The final Rewards-only webpack build passed; its executable output
inventory scanned 642 files without forbidden Supabase configuration.

Fresh CI on initial web commit `f23a9e6` stopped at a newly published gRPC
dependency advisory, before application checks. The follow-up changes only the
root and dispatcher lockfile entries from 1.14.4 to 1.14.5; no audit gate is
weakened. Clean-cache audits are zero for the application, property worker and
dispatcher. Re-run exact-commit CI after that patch. Dependency-only remediation
does not activate or migrate the paused Property AI product.

The backend staging build `4c0fbe55-2e67-4d5b-a5cf-498941745855` was cancelled
before image promotion after the dependency review. Do not use it as accepted
release evidence. The existing dedicated builder has source-bucket viewing
authority; using it requires no new IAM grant. Production traffic was inspected
again and remains on the previous accepted revisions.

The backend follow-up patches gRPC and brace-expansion lock entries and scopes
UUID 11.1.1 only to gaxios 6 and teeny-request 9. Its clean-cache audit reports
zero vulnerabilities, actual CommonJS consumer/buffer-bound checks pass, and
backend TypeScript and bundling pass. Fresh CI is still required on that SHA.

Read-only Cloud SQL inventory confirms staging is PostgreSQL 16. A separate
cached-image check on actual PostgreSQL 16.15 passed the same 59 tests, with
212 grant checks on each of four fixture databases and no skips. Only the
disposable image selector changed; migration SQL and assertions were unchanged.
Containers/networks were removed afterwards. This version-matched local result
still does not certify the live Cloud SQL migration operator's authority.

The private read-only staging execution
`accqui-club-readonly-preflight-20260930-ljqqp` completed successfully on the
existing accepted image. In a read-only transaction it reconciled all 24
registered migration filenames/checksums, identified exactly 025/026 as pending,
and checked the actual operator's schema-create, table-trigger/ownership and
reader-creation preconditions. The referral reader does not yet exist. No DDL
or runtime grant was applied. Its manifest digest is
`99b2cb9046bc3f930b8469d2b7af9d0c4b1d9984f5ea128679b304e3816fb6b3`.
This is preflight evidence, not proof that either new migration is deployed.
The short-lived diagnostic job was deleted after its successful execution;
the fixed-schema Cloud Logging evidence and local job manifest are retained.

The web Events CI on `8fb485a` failed before browser assertions: Next 16.3.8's
default development font loader could not start the server. Playwright now uses
the documented webpack development transport for both test servers, preserving
all fonts, production startup, assertions and readiness limits. The 43 local
synthetic Events journey tests and three transport-config tests pass. The
connected Events service/payment/scanner CI matrix is still required; these
sample results do not certify a real charge or live fulfilment.

The current automated evidence contract accepts self-paid rent for the current
or previous month, with same-month payment and monthly rent between GBP 200 and
5,000. Sponsored/prepaid rent is not silently accepted. Uploading an arbitrary
screenshot alone does not prove a qualifying payment.

Database tests use the actual 025/026 migrations and runtime grants in disposable
local clusters. The added Linux CI job runs both full-schema files, the actual
priced repository tests and HTTP boundary tests. Treat green CI on the exact
new commit as required; do not substitute old PR results or fixture screenshots.

### Later actual staging checkpoint — schema complete, journeys pending

This supersedes the historical pending-migration observations above. Backend
runtime source `34716754f0eeeda0006dbf381574eff3b8fe7693` passed exact-SHA CI,
Staging gate and Container smoke. Cloud Build
`ed8f655d-47c7-4aa0-b4b9-6cbb16a983e7` built and pushed, without deployment,
candidate `sha256:cc995f9281688c294c09203a030ed712b4511912743909b22b4edc37b552106e`.

The first staging attempt applied 025 and rolled back 026 because managed Cloud
SQL role creation did not confer the ownership-transfer authority demonstrated
by ordinary PostgreSQL. After an isolated genuine-grantor rehearsal and explicit
founder approval, fresh staging backup `1790805682094` preceded the actual 026
checkpoint. Execution `accqui-club-026-checkpoint-staging-20260930-skfwv`
applied only 026 and the reviewed grants: **212 checks passed**, all 26 registered
checksums reconcile, three new tables have FORCE RLS and the strict reader owns
two scoped functions. Applied 025/026 bytes and runtime passwords were unchanged.

Cleanup execution `accqui-club-authority-cleanup-staging-20260930-4s5l8`
verified no disposable identities or operator/runtime reader membership and
unchanged original role metadata. The temporary permission was revoked through
its genuine grantor; the localhost proxy stopped and all three private jobs were
deleted. The shared migration job and serving revisions were unchanged. Staging
readiness and the existing five-capability contract, including Events, pass.

This is schema/grant acceptance, **not hosted renter journey acceptance**. No
new feature was enabled and production remains unchanged. Web exact-SHA CI on
`e453a93486e719b33397ce694241316205811559` passed the Events matrix but failed
one general homepage motion test during renderer startup. A bounded readiness
test correction passed all 11 homepage cases in ordinary Chromium in 50.8s,
with zero retries or skips. The navigation case also passed after a fresh 5.6s
development route compile. Scoped lint, application/E2E TypeScript, trust gate
and diff checks pass. No runtime design or behaviour assertion is removed;
WebGL failure/context-loss checks are stricter. Fresh exact-SHA CI is still
required after committing these test-only changes and this checkpoint record.
Do not rebuild migrations, reapply 025, promote the candidate or mark the launch
complete on the strength of these schema and health receipts.

## Release order

### Default-off hosted API checkpoint

The pinned backend image is now deployed to the no-traffic staging revision
`accqui-rewards-api-staging-club-dark0930`, tagged `renter-club-dark`, with its
original environment and full deployment-contract probe preserved. New club
and referral capabilities remain off. Normal API traffic and all pre-existing
tags were verified/restored to their previous mapping. Production is unchanged.

The plan-default `scripts/staging/renter-club-dark-auth-smoke.mjs` made a genuine
synthetic GCP sign-in and passed nine default-off checks, including an actual
zero balance and disabled-route no-store responses. **Its cleanup failed with
503**, so this is not accepted hosted end-to-end evidence. The exact Auth
identity was removed and its Rewards member is closed, with zero evidence or
ledger effects, but personal-data erasure remains pending. No further identity
fixture should be created until the bounded recovery is verified.

A read-only candidate-union check found 16 unrelated pending accounts besides
the fixture. The batch retry was not called. The backend branch prepares an
exact-member, already-closed retry with a locked state guard; it must pass
exact-source CI and dark acceptance before use. This work adds no new secret
grant, funding, production traffic or enabled feature.

The initial staging merchant inventory found no reusable synthetic offer or
funding attestation. The existing test pool has 4,100 available points, with no
top-up made. Clearly labelled synthetic provenance and bounded use of existing
test points still need founder confirmation before enabled hosted acceptance.
Do not replace missing hosted proof with direct database evidence or balances.

The backend bounded-recovery patch passed 426 unit/HTTP/harness checks, all
nine real PostgreSQL 16 deletion integration cases and the exact retry under
the restricted API role. The web dark-auth harness has six local safety tests,
including uncertain provider creation, collision refusal and the distinction
between Auth-only removal and full Rewards erasure. Hosted recovery is still
pending. Web Events CI passed on `85546a7`; the general web/browser job remains
running at this checkpoint. No repeated migration, feature switch or real
payment is justified by these partial gates.

Backend follow-up review additionally tightened non-JSON/chunked transport,
null selectors and UUID canonicalisation. Its production-equivalent HTTP error
mapping is tested. The real-PG receipt covers the unchanged SQL/locked guard;
fresh exact-SHA CI and hosted recovery remain required for the final patch.

1. Freeze implementation, commit/push both combined branches and open linked
   PRs. Require fresh CI, Staging gate and container-smoke success on each exact
   SHA. Attach immutable image digests only after those source checks pass.
2. Inspect staging revisions/config and coordinate shared API use. Build API
   through the documented Cloud Build pipeline with `_APPLY=0`; build web with
   both new flags false. Preserve the existing deployment-contract startup probe
   and every accepted Events capability.
3. Back up the target database. Inspect checksums and pending registry versions;
   allow only additive 025/026. Preflight schema/trigger ownership and the bounded
   referral-reader role creation/ownership transfer using the actual migration
   identity. Do not infer Cloud SQL superuser authority from local Docker tests.
   Never repair permissions with Owner, Editor, broad IAM or BYPASSRLS.
4. Apply the accepted image's migrations and grants in staging and run the grant
   verifier. Deploy default-off, pinned no-traffic candidates. Require dark smoke
   and unchanged Events probes before enabling either feature for isolated tests.
5. Temporarily enable `renter-club` and `referral-attribution` in the API allowlist;
   set web `REWARDS_RENTER_CLUB_ENABLED=true` and
   `REWARDS_REFERRAL_ATTRIBUTION_ENABLED=true`. API and rent-processing worker
   must agree on the lifetime-cap option; preserve their unrelated capabilities.
   Never replace the full current environment with an unreconciled template.
6. Run hosted synthetic acceptance: GCP login, unauthenticated refusal, evidence
   upload/processor/award, zero-balance activation, three taps, unchanged ledger,
   stale quote, capacity race, replay, cross-member/business isolation, expiry,
   partner honour, attribution/referral milestones, old/new stand passes, account
   closure/retention and rollback. Verify no synthetic record is public. Retire
   fixtures and return temporary flags to their prior accepted values.
7. Inspect every live offer's agreed terms, dates, capacity and attestation. Do
   not invent attestations or convert an existing priced reward to make it work.
   Reconcile the existing rent pool without replenishing it or funding referrals.
8. Promote only the same accepted immutable candidates after all required checks
   pass. Use backup, exact migration/grant scope, dark checks and explicit traffic
   rollback. Preserve Careers, Property AI, move-in, visits, banking, mobile and
   Events authority. No real charge is an acceptance shortcut.

## Rollback

Freeze new mutations, disable the new web flags and API/worker club/referral
capabilities, then restore the previous pinned images and configuration. Keep
additive records and historical awards; never reverse accepted points by editing
history or delete original vouchers. The default-off processor retains its old
lifetime guard, so document that temporary rollback consequence rather than
silently promising new awards. Reconcile any accepted GCP writes before a wider
authority rollback. Do not delete Supabase or re-enable its Rewards writers.

Record release source SHAs, migration checksums, Cloud Build IDs, image digests,
revisions, hosted test outcomes and restored flag values in the eventual release
manifest. This checklist is not that manifest and is not evidence of deployment.

## 1 October checkpoint — isolated API subsets and local browser QA

Read this checkpoint alongside the backend's
`docs/cto/RENTER_CLUB_POLICY_DECISIONS_2026-09-30.md`; historical blocked states
above are not instructions to repeat accepted jobs or migrations.

The separate synthetic-only GCP environment accepted 71 core HTTP requests
(actual evidence processing, +200 immediate points, -200 priced reward,
zero-balance standard activation, honour, replay/isolation and attribution),
16 post-honour reporting requests and six primary account-closure requests.
Independent Auth/GCS/SQL reconciliation proved primary identity and both
evidence objects absent, retained financial history, zero net balance and an
empty cleanup queue. Funding remains 400 test points, 200 spent, no reservation;
the approved 1,450 ceiling was not raised. Other synthetic fixtures are retained,
not represented as erased. All five temporary jobs and bounded temporary
processing/invoker grants were retired. The API is paused, IAM-private and
capabilities empty; the dedicated Auth tenant is disabled. Retained SQL, GCS and
secret resources still incur cost. Production/shared staging were not switched.
This accepts API subsets only, not the full user-facing release.

The backend's disposable PostgreSQL 17 acceptance passed 27/27 tests and 212/212
grant checks, including genuinely overlapping last-place and member-limit
races, exact expiry boundaries, repeat-member/30-day reporting, closed-member
exclusion and totals beyond the latest-100 list. That local environment was
removed. These checks do not justify rerunning the successful cloud rent awards.

Web QA added staff-not-ready/no-use, pending duplicate-click refusal, optional
spend failure/retry and foreground expiry coverage. The Chromium suite passed
24/24 desktop/mobile cases with zero retries/skips. Subsequent visual review
found the isolated HTML fixture lacked a viewport meta tag; the corrected
true-phone-width mobile suite passed 12/12 and now asserts 390 CSS pixels.
The card and live-confirmation screenshots were visually inspected at the
corrected width. The two local Next route cases prove fail-closed unavailable
surfaces only; no real authenticated hosted browser journey is claimed.

Two runtime fixes result from these tests:

- Optional spending feedback retains its selected band after failure, allowing
  retry without reactivation, extra points or claiming a saved amount.
- API and web use byte-identical strict voucher-issuance parsing. Impossible
  dates, date-only and zone-less strings cannot obtain the legacy exemption.
  The existing fixed cutoff and genuine older voucher terms are unchanged.

Scoped lint, application/E2E TypeScript, trust gate and diff checks passed.
Fresh full local web runs passed 1,816 unit tests and 580 Rewards boundary tests.
The backend's ordinary unit/HTTP command passed 474 tests; opt-in database suites
in that command were not enabled and are covered only by their separate receipts.

### Subsequent private-web transport checkpoint

See `renter-club-hosted-browser-next-2026-10-01.md` for the accepted build-only API
image, hashes and the remaining hosted-browser/actor gates. The clean backend
source `f189a1e993c04c9f7630e7ef601f76997f6c6a8b` passed its exact-head CI and built
image `sha256:9309059ec5f27c4cd46f58b916fbce50627608c02cc99b503eca8b4f032a4372`
with deployment explicitly skipped. Do not replay the successful cloud jobs.

A server-only, default-off transport now supplies private Cloud Run invocation
authentication separately from the member token across existing Rewards readers
and commands, including deletion after password/Google reauthentication. Signed
GCS operations are unchanged. Local suites now pass 1,864 unit and 663 boundary
tests; 56 isolated/product build-contract tests also pass.
Fresh exact-source web CI/build and hosted IAM/browser acceptance remain required.
The paused isolated tenant/API, production, shared staging and funding are
unchanged. This is not permission to merge, deploy or activate production.
Full exact-source CI and new immutable builds remain required: both earlier
candidate digests predate the runtime fixes and must not be promoted as this
source. Keep the isolated environment paused unless resumption is separately
planned. Next gates are source review/CI, pinned default-off candidates, hosted
positive GCP-login/browser redemption acceptance, live offer/pool preflight and
separately authorised production promotion. Referral awards remain off; Careers,
Property AI, move-in, visits, banking, mobile and Events authority are untouched.
