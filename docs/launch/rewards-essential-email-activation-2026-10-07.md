# Rewards essential email activation — 7 October 2026

Status: **NOT ACTIVATED**. Dedicated sender secrets and a paused scheduler are
prepared. The single approved test was accepted by the provider; the user has
**CONFIRMED INBOX DELIVERY**. Rendering and link acceptance were not claimed. The new runtime variables have no service bindings yet, messaging
migration `008` is not production-applied, and hosted acceptance has not run.
`OUTBOX_ENABLED` must remain `false`. Production migration needs **EXPLICIT
APPROVAL**, with staging first, then private candidate acceptance and controlled
rollout. Every open release gate below remains unchecked.

This record includes the integration owner's fresh read-only cloud metadata and
local source/test receipts. Local verification is not hosted acceptance or
activation. No additional provider send, hosted migration or deployment occurred.

## Authority and ownership

The authorized scope is Rewards sender/scheduler preparation, read-only queue
review, exactly one approved test to the founder-approved recipient, and controlled
Rewards essential transactional rollout after the remaining gates pass. The
one-email authority is now spent. It does not authorize a second test, historical
replay or production migration `008` without explicit approval.

Main owns integration, dispatcher, SQL, runtime, deployment, handoff, workstreams
and architecture. Completed worker changes are reused under that ownership.

- Strictly no Events work: do not inspect, edit, run or deploy its service, jobs,
  routes, templates, payments or data. Do not follow mixed history into Events.
- Existing main/Careers/general outbox and Events remain unchanged. Property and
  the financial ledger remain outside this workstream. Existing GCP messaging
  persistence stays authoritative; preserve issued voucher codes, terms and history.
- Marketing remains off and separately gated. Later activation needs its own
  authority, separate unticked opt-in and purpose-specific server receipts.
  Essential messages do not depend on marketing consent.
- Identity Platform verification and password reset remain provider-managed and
  unchanged. A separate pure rent-notice contract/template is prepared locally;
  its joined source, essential contact authority and durable producer remain
  dependencies. It is not included in this release's dispatcher scope.
- Evidence contains safe resource metadata and aggregate outcomes only. Keep secret
  payloads, recipient addresses, message bodies and provider IDs out of this file.
  No broad IAM/secret access or downloadable service-account keys are authorized.

Reuse [Rewards architecture](../architecture/rewards-web-v1.md) and
[accepted decisions](../DECISIONS.md), with [handoff](../TEAM_HANDOFF.md) and
[ownership](../WORKSTREAMS.md). Current supplied pins below supersede dated rollout
history for this release; parent-owned documents are not edited by this worker.

## Accepted source and production baseline

| Item | Supplied receipt |
| --- | --- |
| Accepted main | `76f5d9e11a0cc4ed0b33152cbf0feddee0c5d217` |
| New integration branch | `ola/rewards-essential-mail-20261007` |
| API authority branch / accepted base | `ola/rewards-essential-mail-authority-20261007` / `249a4c62efe0f93f7ed5b3caed949b23b98c77a1` |
| Only live web target | `accqui-web-rewards-production` |
| Project / region | `accqui-rewards-production` / `europe-west2` |
| Current Rewards web revision | `accqui-web-rewards-production-cat-logo-1007-3b8d` |
| Immutable image | `europe-west2-docker.pkg.dev/accqui-rewards-production/accqui-rewards/accqui-web-rewards-production@sha256:217e92887a75f72ac909f385c6ecd4ea856b240228a83e92c7bb1301b6879403` |
| Runtime identity | `accqui-platform-runtime-prod@accqui-rewards-production.iam.gserviceaccount.com` |
| VPC | Existing private VPC connectivity is working; retain `private-ranges-only` egress. |
| Global sending control | `OUTBOX_ENABLED=false`; must remain false throughout Rewards-only rollout. |
| Rewards runtime bindings | New `REWARDS_ESSENTIAL_*` service bindings are not installed. |

## Completed preparation receipts

| Item | Actual state |
| --- | --- |
| Dedicated provider-key secret | `accqui-web-rewards-production-resend-api-key`, version `1` |
| Dedicated sender secret | `accqui-web-rewards-production-resend-from-email`, version `1` |
| Credential provenance | Existing main provider credentials securely copied into the dedicated secrets; not rotated and no new provider key created. |
| Provider-key restriction | Sending-only key; the management API check returned the expected restricted-key `401`. |
| Scheduler identity | `accqui-rw-mail-schedule-prod@accqui-rewards-production.iam.gserviceaccount.com`; no database or secret access. |
| Scheduler | `accqui-rewards-essential-mail-production`, **PAUSED**, every five minutes in UTC. |
| Exact OIDC target service / audience | `https://accqui-web-rewards-production-piczaj4d5q-nw.a.run.app` |
| Route | `/api/rewards/internal/essential-mail` |
| Scheduler request URL | `https://accqui-web-rewards-production-piczaj4d5q-nw.a.run.app/api/rewards/internal/essential-mail` |

Secret creation and scheduler preparation do not bind the web service, enable
dispatch, establish database execution authority or prove hosted delivery.

The new runtime configuration contract is:

| Variable | Intended binding / gate |
| --- | --- |
| `REWARDS_ESSENTIAL_RESEND_API_KEY` | Dedicated key secret version `1`; binding pending. |
| `REWARDS_ESSENTIAL_FROM_EMAIL` | Dedicated sender secret version `1`; binding pending. |
| `REWARDS_ESSENTIAL_MAIL_ENABLED` | Rewards-only kill switch; keep disabled until release gates pass. |
| `REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT` | Explicit fixed UTC cutoff for fresh work; value/binding pending. Never backdate to admit history. |
| `REWARDS_ESSENTIAL_SCHEDULER_AUDIENCE` | Exact OIDC audience above; binding pending. |
| `REWARDS_ESSENTIAL_SCHEDULER_SERVICE_ACCOUNT` | Exact dedicated scheduler identity above; binding pending. |
| `REWARDS_ESSENTIAL_MAIL_AUTHORITY_ENABLED` | Separate web/API current-voucher eligibility and delivery-status gate; off until accepted. |
| `REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE` | Exact untagged private Rewards API audience, matching existing private transport. |
| API `REWARDS_ESSENTIAL_MAIL_AUTHORITY_SERVICE_ACCOUNT` | Exact Rewards web runtime caller, not the scheduler or a member. |

## Read-only production queue audit

| Aggregate | Supplied count |
| --- | ---: |
| Queued | 0 |
| Sending | 0 |
| Failed | 0 |
| Cancelled | 0 |
| Sent | 1,549 |
| Active | 0 |
| Stale | 0 |
| Uncertain | 0 |
| History records scanned | 2,850 |
| Repeated entity groups in history | 690 |

The 690 repeated entity groups are **NOT proof of duplicate sends**. No duplicate
delivery count is established by that grouping, and the 1,549 sent rows are not an
eligible-send backlog. History was not replayed. These are supplied audit-time
aggregates, not a guarantee that the queue stays empty until activation.

Dispatch eligibility must exclude history and any stale, uncertain, unclassified,
non-Rewards or marketing work. Any hold is exclusion, not deletion or requeueing.
Do not reset attempts, replay imports or infer eligibility from a historical group.

## Single approved test receipt

| Item | Supplied result |
| --- | --- |
| Recipient approval boolean | `true`; founder-approved recipient, address omitted. |
| Provider HTTP send requests | **1** |
| Provider accepted sends | **1** |
| Provider ID | Present; value omitted. |
| Inbox receipt | **CONFIRMED BY USER** after the single accepted send. |
| Rendering and link confirmation | Not separately verified; no second send authorized. |
| Queue claim | None; the test did not drain or claim the production queue. |
| Temporary test job | Deleted. |
| Recorded source digest | `0608fd943b4fdcb3b6b0621f7c885ac27bc0085c8f33d73295b5f889c58f482f`, before provider-ID bounds tightening. |

The initial job failed at startup before JavaScript ran and made **zero provider
requests**. A second execution with corrected arguments completed the same
one-email authority. Two job executions do not mean two email sends: the total
provider send request and accepted-send counts are both one.

Provider acceptance alone proves submission, not inbox delivery. The subsequent
user statement confirms delivery; rendering/link review remains separate. Do not resend to obtain confirmation;
any additional real test email needs fresh authority. The recorded source digest
does not attest the final source after provider-ID bounds tightening.

## Prepared SQL and local verification

New messaging SQL `008` is additive, uses `FORCE ROW LEVEL SECURITY` and an
execute-only runtime binding, and implements a nonce claim with atomic settlement.
There is **no recovery path**: stale or uncertain outcomes must not be automatically
reclaimed, reset or resent. Eligibility is limited to fresh post-cutoff
`offer-vouchers` / `offer_recipient` work. Rent decisions, account notices, marketing
and history are outside that allowlist.

| Evidence | Supplied receipt and limit |
| --- | --- |
| SQL `008` SHA-256 | `39d1394eac7646a5db163cddbbb5ac2db57c52859d40a8df31d45babf74be2a3` |
| Current actual SQL checks | 23/23 passed against the revised raw pins below on disposable PostgreSQL17, including actual restricted identities, cross-key recipient holds and rollback-only acceptance. Task-owned container/network removed; no persistent volume. Earlier SQL receipts do not attest these bytes. |
| Current integration mocked checks | 567 passed across 7 focused mail/Offers Desk client files; 6 focused Offers Desk action checks also passed. Offline/synthetic only. |
| Migration runner / packaging / SQL static checks | 109 passed; actual PostgreSQL acceptance above is recorded separately. |
| Rewards boundary checks | 2,252 passed across 123 files with the Events test excluded. No broader Events validation is claimed. |
| Web TypeScript | Whole-web no-emit check passed after integration. |
| Web production build / lint | Passed with explicit Rewards surface and Identity Platform browser mode; scoped lint passed. |
| API focused checks | 83/83 config, authority and actual synthetic localhost HTTP checks passed with real Express5.2.1. Initial stub-cache failure is superseded. |
| Whole-backend TypeScript / package build | Passed in the isolated genuine-dependency snapshot. Compilation only; no API, worker or acceptance process started. |
| Hosted acceptance | **NOT RUN**; local/static/mocked results do not establish production RLS or hosted dispatch. |
| Production migration `008` | **NOT APPLIED**; explicit approval is still required. Staging acceptance remains a release gate. |

These are the currently supplied test counts. Main may append final counts and
source/image pins after remaining integration changes and verification.

Local source now includes a separately gated private API authority bridge. Before
rendering and immediately before the provider attempt, it checks current contact,
voucher-email consent, ownership, original snapshots, status and London-date
expiry. Provider acceptance is acknowledged to the API before the nonce-bound
outbox settlement. Already-sent voucher status and its first timestamp cannot be
downgraded. Uncertain provider or acknowledgement outcomes remain pending/held,
not eligible for replay. Neither bridge nor runtime is deployed or hosted-accepted.

Default rendering uses the strict SQL override directly through a pure helper;
it cannot silently fall back after a second hidden override read. Canonical
Rewards-only voucher order makes identical saved batches have identical payloads.
Main/Careers legacy sender and status behavior remain unchanged.

The runner and dedicated image packaging are integrated locally: pinned raw SQL,
exact migration actor/target/registry, no automatic replay, separate staging and
production authority, and production staging-receipt plus backup/restore gates.
Packaging requires an explicitly reviewed Node22 image digest; no image has been
built or pushed. Staging migration approval is still outstanding.

## Open release gates — in order

- [ ] Main records the final reviewed source digest and immutable candidate image
  after provider-ID bounds tightening, final test results and the exact reviewed
  SQL `008` checksum. Re-review changed artifacts; earlier receipts do not cover
  later source changes.
- [x] Obtain recipient confirmation of inbox delivery without another send.
- [ ] Complete any necessary rendering/link review using the received test.
- [ ] Apply the reviewed migration to staging first and record actual database
  acceptance of the execute-only binding, forced RLS, fresh-work allowlist,
  nonce claims, atomic settlement and historical/uncertain-work exclusion.
  Disposable PostgreSQL results do not complete this hosted gate.
- [ ] Run private candidate acceptance after staging acceptance. Verify the exact
  OIDC audience and scheduler identity, fail-closed route/configuration, dedicated
  secret bindings, fixed cutoff, disabled controls and rollback. Hosted acceptance
  has not run; no unapproved send or production queue claim belongs in this gate.
  Any further provider test requires fresh user authority.
- [ ] Obtain **EXPLICIT APPROVAL** for production migration `008`, identifying the
  reviewed checksum, target, staging/private acceptance evidence and release plan.
  The earlier sender/scheduler/test authority does not supply this approval.
- [ ] Main applies the approved production migration and verifies the narrow runtime
  execute-only binding. Record the production receipt and recheck safe aggregate
  queue state; exclude history and stale/uncertain work. Do not alter other products
  or grant the scheduler database/secret access.
- [ ] Bind the documented `REWARDS_ESSENTIAL_*` variables to the reviewed Rewards candidate
  using the dedicated secrets and exact OIDC values. Record the fixed activation
  cutoff. Keep `REWARDS_ESSENTIAL_MAIL_ENABLED` disabled and the scheduler paused
  during preparation; `OUTBOX_ENABLED` remains `false`.
- [ ] Complete controlled rollout only after the preceding gates pass. Enable the
  dedicated Rewards mail flag and resume only
  `accqui-rewards-essential-mail-production` for fresh post-cutoff
  `offer-vouchers` / `offer_recipient` work. Record the resulting revision,
  configuration and aggregate outcomes. Marketing stays off.
- [ ] Observe aggregate eligible, claimed, accepted, failed, suppressed, held and
  uncertain outcomes. Stop on scope leakage, unexpected/duplicate dispatch or
  uncertain results; preserve history and provider outcomes. Verify voucher
  status acknowledgement and hold any uncertain acknowledgement; no automatic recovery or resend.

## Rollback checklist

- [ ] Pause only the Rewards essential-mail scheduler and disable
  `REWARDS_ESSENTIAL_MAIL_ENABLED`. Keep `OUTBOX_ENABLED=false` and preserve the
  runtime identity/private VPC through main's release process.
- [ ] If the service changed, restore the accepted baseline image and configuration
  recorded above, including removal of newly added Rewards service bindings where
  needed. Retain the dedicated secret copies and paused scheduler; do not rotate
  shared credentials or change main/Careers/general outbox or Events.
- [ ] Preserve the cutoff, exclusions, suppression, idempotency, nonce claims and
  recorded send outcomes. Disabling dispatch cannot recall accepted/in-flight mail.
  Hold uncertain work for reviewed reconciliation; never clear history or bulk
  requeue/resend. Configuration rollback does not undo additive migration `008`;
  any subsequent database change needs its own reviewed authority.
- [ ] Main records the scoped stop/restore receipt, aggregate outstanding counts and
  unresolved inbox/status limitations. Keep activation off until release gates pass.

## Evidence still to append — main owner

Pending: final source/image pins and test counts after provider-ID bounds tightening;
rendering/link confirmation (inbox delivery confirmed); staging migration and actual acceptance;
private candidate acceptance; explicit production migration approval and application
receipt; installed service bindings and fixed cutoff; controlled rollout/observation
or rollback receipts. None of these outstanding gates is complete in this record.

## Fresh continuation review — 7 October 2026

GitHub main was re-read and matches the accepted web/API base pins above. Cloud
metadata confirmed the web revision/image above still has 100% traffic, and the
dedicated scheduler remains PAUSED with its exact audience/caller. The shared
API staging probe remains intact; no staging deployment was performed.

The signed-out live browser reached the admin and partner sign-in destinations.
Offers Desk instead displayed a load error. The local client fix preserves the
credential authority's unauthenticated 401, while genuine identity unavailability
remains 503; no role was granted or privileged session accepted.

Independent source review found and resolved two uncertainty defects. Pending
resends now retain their original key. SQL binds each occurrence to its recipient
and serializes enqueue for that recipient: queued, sending or blocked work holds
all new occurrences, including refreshed keys and changed addresses. This
conservative hold is recipient-wide and has no automatic recovery/release. Only
confirmed sent settlement permits a later explicit occurrence. A lost enqueue or
final status response now returns pending; it cannot claim a definitive failure
after a possibly committed or confirmed send. Tests include concurrent different
keys, preserved pending form keys and lost final-status acknowledgement.

Current raw pins (earlier SQL/migrator receipts do not attest these changed bytes):

- 008: `39d1394eac7646a5db163cddbbb5ac2db57c52859d40a8df31d45babf74be2a3`
- rollback-only 009: `a4a678a63d3a007304ca5ca28d5156aee350c4edf0576cc52c402415060b7bfb`
- runner: `bbb0e9fa8a28bd84b2a45693d8091138afb0d8fe2da5e7dace8cb6801d1ba873`

Current genuine-dependency API checks: 83/83 authority/config/synthetic local
HTTP tests passed; whole-backend TypeScript and package build passed in an
isolated snapshot. No API process, worker or acceptance runner was started.
Web focused checks, production build, lint and revised actual PostgreSQL acceptance
passed as recorded above. Earlier network/configuration build failures are
superseded. Migration packaging review caught the new index's stale relation
postcondition; the corrected runner expects five relations/four routines, and
actual PostgreSQL executes that exact catalog query. Runner bytes were repinned
and static/actual acceptance rerun successfully. No provider test was repeated,
no hosted migration applied and no source candidate deployed.

Recovered referral/loyalty/prepaid source is absent from accepted API main and
is being integrated on a separate scoped branch. Those capabilities and the
separate default-off rent-notice preparation are not part of this voucher lane.
