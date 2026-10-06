# Stream 6 — consent-aware return reminders

Local implementation only, 6 October 2026. Base:
`12165290c4fc9d3fabf510ad8953157a7b12c9b9`. Assigned worktree:
`/Users/ola/Documents/Codex/2026-09-04/you/work/accqui-sx-return-reminders-20261006`.
Branch: `codex/six-return-reminders-20261006`.
No commits, push, PR, deployment, hosted migration application or activation.
Migrations were applied only to fresh disposable local PostgreSQL acceptance.

## Audit and reuse

Read AGENTS.md, CLAUDE.md, TEAM_HANDOFF, DECISIONS, WORKSTREAMS, Rewards web and
GCP messaging architecture, consent integration, promotional producer audit, and
the parent's `outputs/accqui-six-workstreams-2026-10-06.json` before implementation.
The installed Next 16.3.8 server/client-boundary and Vitest guides were read from
the read-only `accqui-public-policies-v1/node_modules/next/dist/docs` cache.
PostgreSQL skill plus privilege, RLS basics/performance and short-transaction
references informed the execute-only functions, owner-only forced RLS and short
atomic claim/enqueue transactions. No Supabase dependency was introduced.

The gap is scheduled due-item admission, not a missing campaign sender:

- `src/lib/messaging/rewards-campaign-producer.ts`: reused internally for both
  preview and explicit enqueue, fresh exact member/UID/contact, reviewed content,
  configuration, current permission and suppression checks.
- `src/lib/email/rewards-promotional-template.ts`: reused actual reviewed bytes,
  purpose, sender and template key `rewards-promotion-v1`.
- `marketing-dispatch.ts`, `marketing-permission.ts`, `marketing-unsubscribe.ts`:
  reused current purpose/document/member/contact permission, double suppression
  checks and signed unsubscribe; no positive grant is persisted in queue vars.
- `001_messaging_runtime.sql`: reused `messaging_enqueue_batch` within the new
  atomic claim settlement. Its insertion has no producer idempotency constraint;
  the public helper mints a fresh batch each time. A separate durable occurrence
  claim is therefore justified. Existing outbox-row provider idempotency remains
  authoritative; no new provider/template/dispatch bypass was added.
- Existing producer, dispatch, unsubscribe, terminal-retry, outbox and essential
  direct-sender tests were inspected and exercised as focused regressions.
- Read-only merchant-loyalty and rent-support PostgreSQL harnesses supplied the
  cache-only Docker pattern. The existing messaging suppression PG harness and
  unchanged 001/002/003/004 SQL supplied exact role/bootstrap/acceptance patterns.
- Read-only inspection of existing increment
  `40e9130342dd67af38784bf212cbba3506cf9d1c` confirmed referral live UI work belongs
  elsewhere. None of that increment was recreated or edited.

Base favourites represent saved partner IDs, not an implemented background
saved-offer audience. No service/member-session scan or cold-address adoption is
added. The parent must establish the precise approved favourite/eligible-offer
projection and business-return binding at the server seam below.

## Owned changes

- `src/lib/messaging/rewards-return-reminders.ts`: strict server-selection/current
  snapshot contract, deterministic due/expiry planning and producer orchestration.
- `src/lib/messaging/rewards-return-reminders-cloud-sql.ts`: injected existing GCP
  executor; parameterized, execute-only functions; strict finite responses;
  independently gated claim/enqueue and ungated exact token-bound refusal only.
- `infra/gcp/sql/messaging/005_return_reminder_claims.sql`: hosted-unapplied claims,
  global reminder member/contact reservations and atomic existing-outbox enqueue.
- `tests/rewards-boundary/rewards-return-reminders.test.ts`: synthetic authority,
  reservation/concurrency model and mocked SQL executor; no provider.
- `tests/rewards-boundary/rewards-return-reminders-default-off.test.ts`: actual
  checked-in policy-review gate, with no review substitute.
- `tests/rewards-boundary/rewards-return-reminders-postgres-local.ts`: explicit
  disposable cached-PG17 launcher; exact task-only resources/cleanup.
- `tests/rewards-boundary/rewards-return-reminders-postgres.integration.ts`:
  native Node tests against actual PostgreSQL roles, RLS and transactions. Not
  collected by Vitest; direct invocation without the local gate skips the suite.
- This handoff.

## Exact parent scheduled-invoker seam

Parent composition must construct `createRewardsReturnReminders` with:

1. `environment`: existing exact Rewards/Identity Platform/GCP producer gates,
   plus independent `REWARDS_RETURN_REMINDERS_ENABLED === "true"`. Unset or any
   other value denies. Actual source `REWARDS_POLICIES_REQUIRE_REVIEW` still denies.
2. `authorize`: trusted server verification of the exact scheduled caller,
   returning the existing producer `RewardsCampaignAuthority` with `kind: "job"`,
   Rewards surface and promotional-email capability. Called before source reads
   and again by the producer. A request DTO cannot supply this authority.
3. `readCurrent(selection)`: a fresh, independently authorized GCP projection of
   the existing exact member UUID/UID, current verified enabled contact, active
   membership, saved eligible offer or approved business-return source, available
   eligible offer, matching partner, and current reviewed/funded campaign version.
   Return null on unknown/deleted/ambiguous/unavailable. No member session, email
   lookup, browser contact, Careers scan or invented visit confirmation.
4. `repository`: `new CloudSqlReturnReminderRepository(existingSelectedExecutor,
   environment)` only after separate acceptance of 005. No constructor connects
   itself or changes the shared selector. The parent also owns normal trusted
   template-override/dispatch bindings; the real existing defaults are preserved.
5. Call `runDue(serverSelection)` once per exact server-selected occurrence:
   `{recipient: {memberId, uid}, campaignId, campaignVersion,
   source: {kind: "saved_offer" | "business_return", id, version}, slot}`.
   Reject request-supplied recipient authority; neither this DTO nor its IDs
   establish membership, review, permission or funding.

`ReturnReminderSnapshot` is the exported precise callback result type. Required
review/funding references are binding inputs, not evidence that a caller is
trusted. The server must verify them against its current reviewed authority.
Every campaign supplies UTC window start/end and all timing/cap fields:
`offsetsMillis`, `expiresAfterMillis`, `queueDelayMillis`, `maxSnapshotAgeMillis`,
`minContactGapMillis`, `memberWindowMillis`, `maxPerMember`,
`contactWindowMillis`, `maxPerContact`. No default amount, campaign date, offset,
frequency or cap exists. Zero caps deny. The 100-slot parser limit is a technical
input-size bound, not a chosen commercial frequency.

Each slot is due at `max(windowStart, serverAnchor + explicitOffset)` and expires
at `min(windowEnd, due + explicitLifetime)`. Expiry/window are half-open; a queued
undo delay must finish before expiry. Canonical fresh UTC timestamps are mandatory.
Outbox scheduling uses this explicit delay, not the generic 15-minute default.

## Durable semantics and limitations

The occurrence hash binds member, campaign/version, source/version and slot.
Contact/UID changes cannot mint another key; changed source bindings, review,
terms, funding or contact fail fresh fingerprint checks. Claims reserve caps
across reminder campaigns and members sharing a contact. These caps count this
reminder producer's admissions, not every other existing promotional workflow.
If policy requires a unified marketing cap, parent must provide that integration
before activation rather than claiming this table already supplies it.

Claim uniqueness plus member/contact advisory locks prevents duplicate admission
and cap races in the SQL accepted locally against PG17. Enqueue locks the exact token-bound claim,
checks expiry and current GCP suppression, and calls the existing enqueue
function in the same transaction as settlement. No network/provider/consent API
call is held inside a SQL transaction. Cross-service consent/campaign reads are
fresh checks before queue, not an atomic cross-database revocation barrier.

Definite refusal after claim and before any enqueue attempt is terminal for that
key. Fermat cross-review identified that the adapter's shared admission gate also
blocked this cleanup after withdrawal, stranding an unused cap reservation. Fixed:
`claim`/`enqueue` remain independently gated, but `refuse` validates a strict
SHA-256 key/UUID token and executes only the exact refuse function, without reading
admission policy. SQL transitions only that exact token-bound `claimed` row to
`refused`. It never enqueues/sends and sanitizes all failures. The orchestration
calls it only when enqueue was definitely never attempted, never after an unknown
or attempted enqueue. Adapter/worker regressions cover reminder-gate, supplier-
policy and checked-in-review withdrawal, terminal replay after restoration,
independent denial of new admissions and no cleanup after uncertain enqueue.
The earlier in-memory gate-withdrawal check was model evidence only, not adapter
or PostgreSQL proof; its description now makes this explicit. If the parent's
selected transport itself becomes unavailable or revokes SQL access, cleanup can
still fail and correctly requires reconciliation; no automatic cap release.

A claimed occurrence is never automatically stolen/released by age; pending
reservations remain counted at every age. Crashed/lost claim responses require
reconciliation. Queued reservations count conservatively even if cancelled or
failed. Replayed cancelled batches refuse; failed/missing rows require
reconciliation. Same-key queued replay returns `already_queued` with the original
batch and never invokes enqueue again. If enqueue's response is lost, the worker
returns `reconciliation_required`; it does not release the reservation, create
another row, contact a provider or report successful delivery.

`queued`/`already_queued` mean durable queue admission evidence only, not provider
acceptance or inbox delivery. Existing provider outcomes, row keys, dispatch
consent checks and essential ticket/account messages remain unchanged.

Before live use the parent must also implement/accept source cancellation and
closure handling for already queued reminders, and expiry/offer/campaign checks
at actual dispatch (which may be later than scheduling). This stream rechecks
those facts before queue and does not modify the shared sending pipeline. The
existing dispatcher still owns provider uncertainty; no failed batch is blindly
re-enqueued by this module. There is no live Cloud Scheduler route/job or cadence.

Hashes/UUIDs are pseudonymous, not anonymous. Receipt/suppression/claim retention,
erasure and accountable reconciliation policy are unresolved; no retention job
or automatic claim purge is included.

## Verification receipt

Node: `/opt/homebrew/opt/node@22/bin/node` (`v22.23.2`). Dependencies were borrowed
read-only through a temporary ignored `node_modules` link to
`accqui-public-policies-v1/node_modules`; no package/lockfile change or installation.
Vitest used `--configLoader runner --no-cache` to avoid writing to that cache.

Commands from the assigned worktree:

```sh
/opt/homebrew/opt/node@22/bin/node node_modules/vitest/vitest.mjs run --config vitest.rewards.config.ts --configLoader runner --no-cache tests/rewards-boundary/rewards-return-reminders.test.ts tests/rewards-boundary/rewards-return-reminders-default-off.test.ts tests/rewards-boundary/rewards-campaign-producer.test.ts tests/rewards-boundary/rewards-marketing-dispatch.test.ts tests/rewards-boundary/rewards-marketing-terminal-retry.test.ts tests/rewards-boundary/rewards-marketing-unsubscribe.test.ts tests/rewards-boundary/rewards-marketing-unsubscribe-route.test.ts tests/rewards-boundary/rewards-marketing-outbox.test.ts tests/rewards-boundary/rewards-marketing-direct-sender.test.ts
/opt/homebrew/opt/node@22/bin/node node_modules/eslint/bin/eslint.js src/lib/messaging/rewards-return-reminders.ts src/lib/messaging/rewards-return-reminders-cloud-sql.ts tests/rewards-boundary/rewards-return-reminders.test.ts tests/rewards-boundary/rewards-return-reminders-default-off.test.ts
/opt/homebrew/opt/node@22/bin/node node_modules/typescript/bin/tsc --noEmit --incremental false
/opt/homebrew/opt/node@22/bin/node tests/rewards-boundary/rewards-return-reminders-postgres-local.ts
/opt/homebrew/opt/node@22/bin/node --test --test-reporter=spec tests/rewards-boundary/rewards-return-reminders-postgres.integration.ts
/opt/homebrew/opt/node@22/bin/node node_modules/eslint/bin/eslint.js tests/rewards-boundary/rewards-return-reminders-postgres-local.ts tests/rewards-boundary/rewards-return-reminders-postgres.integration.ts
git diff --check
```

Focused tests: **171 passed in 9 files**, including **72 new synthetic checks**.
Whole-web TypeScript (including both PG harnesses) and all six owned TS files'
scoped lint passed. Initial PG harness typing needed the Next-augmented
`NODE_ENV: "test"` and explicit `PoolClient` query typing; final full check exited 0.
The earlier
TypeScript check found only new fixture typing issues (an optional callback type
and widened mock literal returns); explicit existing-interface mock types fixed
them and the final full check exited 0. The first reminder run had one assertion expecting expiry while the
freshness gate correctly denied first; the test now uses an explicit longer
synthetic freshness allowance to exercise expiry. An initial Vitest invocation
with deprecated `--cache.dir` failed before running; corrected to `--no-cache`.
The temporary dependency link is tooling only; the cache target and all dependency
manifests/lockfiles are unchanged. Both new PG files resolve dependencies from the
repo, not a checked-in absolute cache path. `pg` loads lazily only in the enabled
local suite. The temporary link was removed after final checks. All eight new
owned files passed `git diff --no-index --check` whitespace validation (normal
untracked files are not covered by `git diff --check` alone). The owned changes
remain uncommitted for parent integration.

## Genuine isolated PostgreSQL acceptance

The launcher pins cached `postgres:17-alpine` image
`sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24`.
Observed server: `server_version_num=170011` (PostgreSQL 17.11). It uses an empty
task-owned Docker config inside this worktree, a random labeled container/network,
disabled bridge IP masquerading, `--pull never`, tmpfs storage and random loopback
port only. It inherits no credentials/Docker contexts/database environment and
never accepts a hosted URL. The fixture creates exact IAM-named SQL roles with
NOSUPERUSER/NOBYPASSRLS (synthetic role fixtures, not actual IAM authentication).
Every run removes its exact container/network/config and retains no DB volume.
Local Docker socket access needed sandbox escalation; no cloud authority was used.

Actual acceptance covers:

- Existing 001 + staging ACL repair 003 + 004 coexistence; unchanged rollback-only
  002 before/after 005 and after the scenario matrix; existing function definitions
  and ACLs byte-for-byte unchanged. Missing 004, wrong actor, SET ROLE and duplicate
  application deny/rollback; rollback-only 005 leaves no table/functions/registry.
- Actual staging/production runtime execution grants, no direct table privileges,
  no PUBLIC function grants, private-helper/outsider denial, forced owner RLS.
  Temporary local SELECT/INSERT/UPDATE grants demonstrate actual row hiding and
  WITH CHECK refusal under nonowner roles; all temporary grants roll back.
- Eight concurrent same-key claims, distinct-key member and shared-contact cap
  races, queued frequency/windows, aged unsettled claims, eight enqueue contenders,
  caps during uncommitted enqueue. A held member advisory lock and `pg_locks`
  inspection prove four overlapping blocked runtime transactions, not just a
  sequential Promise test masquerading as concurrency.
- Claim/enqueue/refusal transaction rollback, actual close of an uncommitted
  connection, failed enqueue rollback and exact token/member/contact rejection.
  Real COMMIT followed by deliberately discarding its result and reconnecting
  proves original-batch replay. This models response loss, not packet-loss fault
  injection or provider acceptance; uncertain outcomes are never resent.
- Atomic current SQL suppression/expiry refusals, legacy unsubscribe vs essential
  suppression separation, terminal refusal/replay, cancellation of queued rows,
  conservative cancelled caps, failed/missing-row reconciliation and no send rows.
  A genuinely dispatcher-claimed row cannot be cancelled by the existing helper;
  the test explicitly preserves the pending actual-dispatch recheck blocker.

First 27-check PG run passed. Expanding to 29 exposed a synthetic fixture's host
vs database clock assumption in the dispatch-claim check (28 passed/1 failed);
the test now uses the same DB clock as existing enqueue's microsecond scheduling
clamp. Final acceptance: **29 passed, 0 failed, 0 skipped**, with successful exact
task-owned resource cleanup. No functional DDL change outside 005 was needed or
made. SQL acceptance is
real local PG evidence, separate from mocked adapter/model tests; hosted/real IAM
and cross-service revocation remain unproved.

Still required: separately authorized exact-resource hosted migration/acceptance,
actual dispatch expiry/source/offer/campaign/cancellation rechecks, reviewed
commercial schedule/caps/funding, current policy/manifest/template/supplier review,
trusted scheduled caller/source implementation, unified contact-cap policy if
required, receipt/claim retention and explicit live activation remain unresolved.
No real user/evidence, secret, provider, hosted database or cloud call was made.

## Exact parent integration checksums

SHA-256 below is over each final file's bytes. Paths are relative to the exact
assigned worktree printed at the top; these seven files plus this handoff are
the complete eight-file patch. The handoff's own checksum is returned separately
to avoid a self-referential checksum. HEAD/base remains
`12165290c4fc9d3fabf510ad8953157a7b12c9b9`; nothing was committed/staged.

```text
c5b8baee7281aed4eca843950cb411e59c304c462ab3e7775faba31787813ec4  infra/gcp/sql/messaging/005_return_reminder_claims.sql
d0080f227f45eb9bb2a3c889bdba4d3fcf5bae9a6ab335a74d87413e12dd915c  src/lib/messaging/rewards-return-reminders-cloud-sql.ts
6d57831828e2d5221330bbe1bcc202f08d1e85ad56220b59dee6d84bb38719f7  src/lib/messaging/rewards-return-reminders.ts
c09bb7d557a6159f8cb80c327ae7a2b31ceeccee753b341fd56f2526812702dd  tests/rewards-boundary/rewards-return-reminders-default-off.test.ts
8b41cd59322973a6c6ebabe630cdb354934fd672dca248fe8fa85a5368585ed1  tests/rewards-boundary/rewards-return-reminders-postgres-local.ts
151d36b86ad955a00134a3685c9d4bbab88f668ffa061db9f491a90f48d0e8fc  tests/rewards-boundary/rewards-return-reminders-postgres.integration.ts
14b15dc2ebbc02960b007a874a74dbd7499e5b4504c75f5b7a3e1a8e518cf92d  tests/rewards-boundary/rewards-return-reminders.test.ts
```
