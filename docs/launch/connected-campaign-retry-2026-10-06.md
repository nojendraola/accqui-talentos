# Campaign pending retry correction — 6 October 2026

Worktree: `accqui-connected-campaign-retry-20261006`; branch:
`ola/connected-campaign-retry-v1`; exact parent base:
`2e997855a621e9ecb5b3d4a3578602add8204945`.
Local implementation and disposable synthetic tests only. No shared binding,
package/lock/cache edits, external provider, hosted SQL, cloud, real data,
approval, activation, push, PR or main changes.

## Corrected boundary and unchanged parent contract

The former audience page committed its cursor before awaited eligibility reads;
a later deadline could discard earlier successful selections without a claim.
007 now atomically persists every discovered source/slot in private pending state
before advancing discovery. Returning a page, reading a positive snapshot or
returning `null` **does not acknowledge admission**. Null remains indistinguishable
unknown/refused and is never promoted to a definite terminal decision.

The existing `createCurrentReturnReminderAuthority` factory and `selectDue()`
selection DTO remain unchanged. No new shared binding or completion callback is
required. Parent keeps its existing authority/route/scheduled/dispatch composition.
This changes the owned **hosted-unapplied** 007 source only, not 001–006. Before
any application the parent must review the new exact 007 checksum/DDL. If 007 has
ever been applied to a target, do not replace it there: obtain a separately
authorized forward migration instead. No hosted state was inspected or changed.

Pending stores only the exact selection, original existing due key, reviewed
expiry and internal issuance/checkpoint counters. It is not a positive consent,
source, contact or send lease. SQL derives exactly the existing
`planReturnReminder` occurrence bytes, without salt, UID/contact-dependent key,
new engine, second outbox or alternative occurrence. Timing is aligned to the
existing millisecond projection; no policy defaults/window extension are added.

On a subsequent page, only a **persisted 005 claim matching due key, member and
expiry** is acknowledged. The checkpoint sweep is bounded by the requested page
limit; matching claims beyond that sweep also exclude reissuance immediately.
Claim rollback leaves work pending. Committed `claimed`, `queued` and `refused`
rows keep 005/006's existing replay, cap reservation and uncertainty rules.
In particular, a lost committed claim response remains busy/reconciliation work:
no timeout takeover, release, replacement batch, reactivation or new key. This
patch does not convert an existing post-claim refusal into automatic resend.
A pre-claim cap refusal without a durable claim remains pending/retryable.

Every page discovers, checkpoints and issues at most 25 candidates each; the
factory retains four pages/100 returned candidates and 25 selected recipients.
Fresh discovery and least-recently-issued pending retries alternate priority.
Successful/unknown candidates repeated within an invocation are read only once.
Discovery still wraps normally on exhaustion, but is never rewound to recover an
aborted invocation. Pending work remains available independently of that cursor.
Source/campaign revocation and original DB-clock expiry/queue delay continue to
exclude work. Expired pending rows are retained, not purged or treated as a new
approval. No rent retention rule is changed.

Issuance is not an exclusive execution lease: concurrent invocations may perform
duplicate eligibility reads. Their actual admission is serialized/deduplicated by
the existing 005 claim and 006 outbox. No SQL lock is held across source/Identity/
permission I/O. No provider uncertainty can resurrect a claim or sending row.
Exact publisher roles, immutable authority/revocation and default-off controls
remain intact. The pending table has forced RLS, PUBLIC/runtime direct privileges
revoked and exact owner policy. Existing two runtime EXECUTE grants are unchanged;
there is no runtime acknowledgement/approval function.

## Focused verification

- New distinct retry regression: **11 actual disposable PostgreSQL 17.11 checks**,
  zero failures/skips. Committed issuance/response loss; controlled 20ms synthetic
  I/O deadline after selection with separate connection/100ms lock timeout;
  alternating discovery/retry fairness; transaction rollback; rolled-back versus
  discarded committed claim response; pre-claim cap refusal; concurrent contenders
  (one original claim/batch); actual 006 enqueue/replay (one outbox row, no sends);
  DB-clock expiry after controlled 450ms delay; revocation/no reinstatement;
  restricted runtime/forced RLS. The deliberate response discard/deadline model
  is not a real hosted packet-loss, identity or provider-delivery proof.
- Affected SQL authority suite: **11 PG17 checks**, including migration rollback,
  exact-role/execute-only constraints, unchanged 001–006 function bytes/ACLs,
  immutable authority and bounded concurrent discovery/retry. The former
  non-overlapping-discovery assertion now correctly distinguishes issuance from
  claim exclusivity; an unclaimed pending occurrence intentionally reappears.
- **28 focused authority/default-off boundary checks passed** in two files,
  including selection-not-acknowledgement, per-invocation duplicate filtering,
  unknown retry and the existing actual route deadline/default-off checks.
  Whole-web strict TypeScript, scoped lint and whitespace checks passed (exit 0).
  Total: **50 distinct checks**, 22 actual PG17 plus 28 synthetic web boundaries.
  The older 146-test worker suite/build/browser checks were not rerun for this
  server/SQL correction. One new mock initially exceeded the requested shrinking
  page bound; corrected fixture passed without relaxing production validation.

Both PG launchers reuse the accepted cache-only Docker launcher, with cleared
credentials, random loopback port, no image pull, fresh labelled network/container,
tmpfs storage and exact cleanup. Cached image:
`sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24`.
All task-owned container/network/empty Docker config resources were removed after
each run, with no persistent volume. Initial sandbox denials created no database
resources; local-only permission then allowed the controlled runs. Node22 cached
dependencies were linked temporarily and removed before commit; no installs.

Commands (assigned worktree only):

```sh
/opt/homebrew/opt/node@22/bin/node tests/rewards-boundary/connected-campaign-retry-postgres-local.ts
/opt/homebrew/opt/node@22/bin/node tests/rewards-boundary/connected-campaign-postgres-local.ts
/opt/homebrew/opt/node@22/bin/node node_modules/vitest/vitest.mjs run --config vitest.rewards.config.ts --configLoader runner --no-cache tests/rewards-boundary/connected-campaign-authority.test.ts tests/rewards-boundary/connected-campaign-default-off.test.ts
/opt/homebrew/opt/node@22/bin/node node_modules/typescript/bin/tsc --noEmit --incremental false
/opt/homebrew/opt/node@22/bin/node node_modules/eslint/bin/eslint.js src/lib/messaging/rewards-return-reminders-authority-current.ts tests/rewards-boundary/connected-campaign-authority.test.ts tests/rewards-boundary/connected-campaign-postgres.integration.ts tests/rewards-boundary/connected-campaign-retry-postgres.integration.ts tests/rewards-boundary/connected-campaign-retry-postgres-local.ts
git diff --check
```

## Owned files and remaining true checkpoints

Seven files: owned messaging007; current authority module; two affected authority
test files; distinct retry PG regression/launcher; this handoff. No parent/shared
source changed. Postgres skill privilege/RLS/short-transaction rules informed
private pending state and reuse of durable claims without locks over I/O.

Still required before live activation: separately authorized hosted migration/
grant/restore acceptance, reviewed campaign/source/commercial timing/funding,
genuine current identity/source/consent and scheduler acceptance, private pending
selection/UID retention/erasure and uncertainty reconciliation procedures. No
expiry-derived deletion schedule or commercial defaults were invented.
Cross-service revocation/provider invocation remain non-atomic. This fixes
pre-claim cursor loss, not real send acceptance, supplier policy or evidence fences.
