# Connected Rewards hosted acceptance — 6 October 2026

Assigned checkout: `accqui-connected-hosted-acceptance-20261006`, branch
`ola/connected-hosted-acceptance-v1`, base `4d732dd78f05bcea24738caff8c7eafbd95497fb`.
Only three new `scripts/gcp/connected-rewards-acceptance*` files and this handoff
are owned here. Source implementation/metadata observation is complete; rollout
and activation remain blocked. No cloud mutation, secret payload, real member,
award, funding, mail, IAM, DNS, job execution or deployment was used.

## Connection and existing contracts

`connected-rewards-acceptance.mjs` calls the actual read-only gcloud metadata
adapter on `--inspect`; ordinary invocation makes no cloud call. It imports the
existing API `scripts/wallet/hosted-preflight.mjs` and its bounded JSON reader /
evaluator for optional Wallet evidence. It imports the existing extension rollout
planner's capability and migration vocabulary. It does not reproduce Wallet's
receipt engine, build an executor or silently extend the older planner's scope.
That planner ends at 039; it cannot authorize the current connected migration
set. `infra/gcp/STAGING_DEPLOY.md`, deploy policy-byte preflight and Wallet launch
candidate/checklist remain the release procedure. Their executors are not run.

All plan phases are immutable and `executable:false`; authority is `none` and
release/activation permission is always false. A caller's hash references are
evidence locators, never current independently authorized approval. Missing 045,
other final commits, providers, source authority, budgets/dates/funding or devices
are explicit blockers. Proposed parent 051 is a **DB-only fence**, not external
storage/output drain proof or a ready `EvidenceReadBarrier`, and does not clear
the existing 045 source/coordination gate. Parent must review the exact complete
manifest, including 051 and other new reservations, without renumbering or no-ops.

No UI, API composition/config/OpenAPI, SQL, grants, package or lockfile is edited.
No PostgreSQL/Expo/Next implementation is performed. Parent owns final source
inventory and combined PG acceptance; the historical 77/24/12 runs are not rerun
or added to this stream's counts. Careers, Property, Events and serving production
state are preserved. Existing modern Wallet UI and official branding are reused.

## Actual read-only receipt

Successful inspection started `2026-10-06T19:42:53.398Z`. These are per-resource
observations, not an atomic cloud snapshot or image/source provenance proof.
Final integrated CLI inspection ran `19:45:56.099Z`–`19:46:08.884Z` on the same
date: all four serving revisions/digests, zero/three Wallet secret counts and
missing read-only job matched. Cloud authentication, serving metadata and new
feature default-off checks passed; the generated plan still returned exit 1,
`releasePermitted:false`.
Before any later owner action, refresh/reconcile the exact traffic and digests.
The initial repeated-field projection attempt was unverified; gcloud describe
does not accept list filtering. The corrected adapter uses explicit flattening
and exact-service/revision `list` filters returning names only. The successful
receipt below supersedes those attempts without upgrading their outcomes.

Authentication: **pass** — fresh `projects describe accqui-rewards-staging`
succeeded. No operator account or token was emitted. No reauthentication is
currently required. If a future fresh read specifically reports expired/invalid
grant/reauthentication, the tool stops before all other reads with this one step:
run `gcloud auth login` locally for the existing authorized operator, then rerun
`--inspect`; do not paste credentials. Permission/network failures are separate
unverified outcomes and do not prescribe login.

| Exact project / service | Normal traffic | Actual image digest |
| --- | --- | --- |
| `accqui-rewards-staging` / `accqui-rewards-api-staging` | 100% `accqui-rewards-api-staging-00106-kad` | `sha256:61a2aad3c6536535f417b7914a1000faa99161e9a39fa1469671b021f225fabc` |
| `accqui-rewards-staging` / `accqui-web-rewards-staging` | 100% `accqui-web-rewards-staging-00028-7jd` | `sha256:e15dd4e0ea6eed67c2989408e0060a733e16e714467eb467807ad2616669f990` |
| `accqui-rewards-production` / `accqui-rewards-api-production` | 100% `accqui-rewards-api-production-00021-wuf` | `sha256:303c52db95ca8449368ab80ac612e0763255aceacc3a75da24ed79f31115f616` |
| `accqui-rewards-production` / `accqui-web-rewards-production` | 100% `accqui-web-rewards-production-places-v1` | `sha256:a4aa229159b09e9c3b5507bd072e9b1e4022b97f672ca10280f3da78ca961e23` |

Latest-ready differs on staging API: `accqui-rewards-api-staging-club-recover2-1001`.
It has tagged access only; it is not the 100% serving image. Latest-ready matches
the normal-traffic revision on the other three services.

Exact retained tag map (all unlisted percentages below are zero):

- Staging API: `00092-coy → rent-rules-v1`, `00094-biz → rent-acceptance`,
  `00095-ner → super-admin-v1`, `00101-nix → gcp-auth-v1`, `00105-lew → gcp-v2`,
  `00106-kad → offers-v1` (100%) and `rv1` (0%); `club-recover2-1001 →
  renter-club-dark` and `club-recovery-v2`. Prefix: `accqui-rewards-api-staging-`.
- Staging web: `00022-t5r → sess-v2`, `00028-7jd` untagged (100%), `00037-xag →
  gcp-v2`, `00038-xac → offers-v1`. Prefix: `accqui-web-rewards-staging-`.
- Production API: `00008-zux → pub`, `00012-fah → gcp-rewards-v1`, `00013-hap →
  gcp-rewards-v2`, `00014-gem → gcp-rewards-v3`, `00020-fih → launch-20260929`,
  `00021-wuf → launch2` (100%). Prefix: `accqui-rewards-api-production-`.
- Production web: `00009-q2c → messaging-gcp`; `places-v1 → deal-ai` (100%) and
  `places-live` (0%). Prefix: `accqui-web-rewards-production-`.

All inspected new extension selectors are absent/not exact-true on all four
normal-traffic revisions: privacy/challenges/Club-admin, native Wallet issuance /
HTTP/exchange, referral rules/execution/campaigns/attribution, renter Club,
partner reports, return reminders, campaign producer and marketing selectors.
The tool emits only `{configured,enabled}` booleans, with enabled meaning exactly
`true`; it does not validate unknown non-boolean configuration values or infer
the full runtime's defaults from these observations.

Existing web financial/redemption selectors: staging financial is configured /
not exact-true; staging redemption is configured / not exact-true. Production
financial is configured / not exact-true; **production redemption is configured /
exact-true**. Those two names are absent on inspected API revisions. Existing
redemption authority is preserved; no flag is altered or inferred safe to enable.
Current probe/capabilities, private invokers, actual Firebase rewrite/tag, source
attestation, tenant/session/roles and provider authorization remain unverified.

Wallet Secret Manager metadata: staging's bounded `accqui-.*wallet` name query
returned zero secrets. Production returned exactly these three, each with numeric
version `1`, state `ENABLED`:

- `accqui-wallet-apple-certificate-production`
- `accqui-wallet-apple-signing-key-production`
- `accqui-wallet-apple-wwdr-production`

No contents were read. Certificate expiry/key match, staging reuse permission,
runtime access, Apple/APNs acceptance and retained protection-key custody remain
unverified. No Google-specific configuration names appeared on the inspected
normal-traffic revisions and no Google Wallet secret matched this bounded name
inventory. Google uses keyless IAM signing; name absence cannot prove absence
of an externally retained issuer/class manifest or establish issuer/signing/class
authorization. Those remain unverified; no signer/class/provider request was made.

Historical read-only job `accqui-verify-migration-auth-20260912-4j9cs` is **missing**.
Its existence query is not a schema result. Hosted registry, 041/045/051/pending
checksums, grants, operator capability and restore/rollback are **unverified**.
No job was created/executed and no migration runner/password-rotation path was
invoked. Supply an already independently retained sanitized read-only result
to the parent; do not fabricate a result from healthy service metadata.

## Exact source references observed locally

| Repository | Assigned/integrated HEAD | Local `main` | Cached `origin/main` (no fetch) |
| --- | --- | --- | --- |
| Web | `4d732dd78f05bcea24738caff8c7eafbd95497fb` | `860dd4ca40db2ad70e640f67ca9a1699820c768b` | `e953744471912e82d752a4b973fe0470f152eb24` |
| API | `41c65beec745d3eca29a4e78c219aa65994f0e2d` | `f219201e56b41ebdcf796e83f0d0bd99518660df` | `b07a833a81e1e2cae1cbd20b04909fd14d093755` |

The accepted-main pins match the user/central receipt, including genuine Wallet
041. They are not serving-source attestations, remote freshness or a final new
worker composition. Web HEAD above is this increment's starting source; its
working tree contained these owned new files during observation. The containing
commit is returned with the worker handoff. API was read-only/clean at observation.

## Concrete plan and physical-device checkpoint

The tool produces eight ordered phases: freeze → existing pipeline build with
deploy off → complete schema/operator/restore review → immutable uniquely tagged
candidate with **zero normal traffic** → proposed zero-write reads → separately
approved provider/device acceptance → separately approved owner-selected traffic
schedule → exact observed traffic/config rollback. No percentage schedule, stop
window, SuperAdmin commercial value or missing candidate digest is invented.
The rollback snapshot includes current actual traffic, retained tags, normal
traffic digests and boolean flags; compatibility/quiescence still need acceptance.
Never down-migrate, rewrite evidence/ledger history, resend or reaward uncertainty.

Optional zero-write acceptance can use an existing isolated approved staging
endpoint only after its read path and flags are confirmed. Propose protected
GET/HEAD refusal and business-isolated report reads; allow its existing POST-only
CSV export only after confirming no state is created. Do not call member bootstrap,
one-use exchange, evidence-intent consumption, consent/identity writes, provider
actions or financial paths. This worker ran no endpoint test or enabled gate.

**Physical checkpoint is not satisfied.** Before a real pass or provider work,
the release owner must authorize the exact isolated devices/fixtures and current
issuer, ingress, privacy, source, schema, identity, risk, retention, funding where
relevant, cleanup and rollback receipts. A simulator, browser viewport, provider
ACK, signed download or source-only test cannot satisfy it.

Once those gates and separate device/fixture authority exist, the user's exact
step is: on a **physical iPhone**, open Safari at the owner-approved staging
origin, sign in as the approved isolated member, open `/app/card`, select
**Request Apple Wallet link**, open the resulting same-origin link once, choose
**Add**, then open Apple Wallet and confirm the displayed pass. On a **physical
Android** phone, use Chrome and the same approved `/app/card` flow, select
**Request Google Wallet link**, complete **Save to Google Wallet**, then open
Google Wallet and confirm the pass. Record OS/model and an independently retained
redacted session receipt; do not paste pass links/tokens/device/member identifiers.
These are future gated steps, not an instruction to issue a pass now.

| Physical test, both platforms | Genuine observation required | Current outcome |
| --- | --- | --- |
| Install/current identity | Correct approved member/profile/confirmed balance, Apple registration or Google save, stable pass identity | Unverified |
| Source refresh | Approved nonfinancial profile change through existing source; actual replay/APNs-fetch or Google update and displayed refresh | Unverified |
| Isolation/refusal | Second approved member cannot use first member's link; expired/revoked/disabled/wrong-tenant rejected; no hidden issuance | Unverified |
| Offline/reconnect | Phone offline during approved fixture source transition; reconnect reaches current state without inventing immediate offline revocation | Unverified |
| Closure | Separately approved fixture closure; retained server revocation and actual unusable/voided display; uncertain delivery stays unverified | Unverified |
| Expiry/purge/rollback | Expiry/purge distinguished from remote revocation; gates off refuse new issuance without provider work; exact fixture cleanup | Unverified |

Evidence admission stays off even if proposed 051 or Wallet device tests pass:
actual storage/workload identity, output/old-writer quiescence and reviewed
retention/erasure remain independent. Rent evidence retains the existing verified
rent gate, £1 = 1 point, 1,500/month, one award/member/month, one ledger and zero
lifetime pilot cap; final-decision retention is 12 calendar months plus individual
exceptions. Reports/customer redemption are not verified sales. Referral values,
caps, budget, signup/completion dates remain SuperAdmin choices.

## Reproduction and bounded verification

```sh
/opt/homebrew/opt/node@22/bin/node scripts/gcp/connected-rewards-acceptance.mjs
/opt/homebrew/opt/node@22/bin/node scripts/gcp/connected-rewards-acceptance.mjs --inspect
/opt/homebrew/opt/node@22/bin/node --test scripts/gcp/connected-rewards-acceptance.test.mjs
```

Optional `--api-root <read-only checkout>` selects the existing contracts;
`--wallet-evidence <sanitized receipt>` calls Wallet's actual bounded evaluator.
`--candidate <sanitized JSON>` uses its bounded duplicate-key-rejecting reader.
Candidate exact keys: `schemaVersion` (1), `apiSource`, `webSource` (full SHAs),
`apiImage`, `webImage` (sha256 digests), `configurationSha256`,
`migrationManifestSha256`, `workerCommits`, `receipts`, `trafficSteps`.
Worker keys: evidence/referral/prepaid/loyalty/reports/reminders/parent. Receipt
keys are the fixed `independent_receipt_missing` check IDs in the default plan.
Null/missing references remain blockers; a reference is never approval. An exact
traffic schedule is a future owner proposal only. No candidate was supplied here.

Exit 1 means a successfully generated **blocked** plan, including after successful
metadata inspection; exit 2 means invalid arguments/contracts/input. There is no
execution option. Individual native gcloud calls have a 15-second process bound,
128-KiB output bound, resource-count limits and a 120-second shared observation
deadline (an already running command can add at most its 15-second bound).
Only fixed target describe/list commands with explicit field formats are used;
no raw errors or complete configurations appear in receipts.

Final focused result: **18/18 Node22 checks passed**, zero failures/skips, exercising
the actual imported existing contracts, exact target/format/mutation exclusion,
traffic/latest-ready distinction, enabled-gate refusal, baseline flag preservation,
auth stopping, error/PII/token redaction, metadata-only custody and immutable
blocked plan. These tests use synthetic cloud responses; the separate actual
gcloud receipt above proves only those metadata reads. No local/hosted PG,
provider/device/browser/image-build acceptance is claimed. No dependency cache
link or installation was needed. Parent final inventory/PG remains complementary.
Node syntax checks, scoped cached ESLint (`no-unused-vars`/`no-undef`, explicit
Node22 globals) and whitespace checks passed. No full application lint/type/build
or formal security scan is claimed. Graph data was absent; no derived graph files
were generated outside the user's exclusive four-file write scope.

Owned files: `connected-rewards-acceptance.mjs`,
`connected-rewards-acceptance-cloud.mjs`, `connected-rewards-acceptance.test.mjs`
under `scripts/gcp/`, plus this handoff. Final commit/check/clean status is returned
to the parent. True remaining checkpoints: complete final source/045/051 scope,
independent durable approval and real identity/risk/source providers, actual
terms/budgets/funding, hosted schema/grants/restore, ingress/custody/privacy,
retention/erasure, old/new writer/output quiescence and physical device acceptance,
then separately authorized controlled rollout. Metadata success clears none of them.
