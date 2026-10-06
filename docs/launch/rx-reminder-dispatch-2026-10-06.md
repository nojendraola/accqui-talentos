# Return reminder dispatch controls — 6 October 2026

Worktree: `accqui-rx-reminder-dispatch-20261006`; branch:
`codex/rx-reminder-dispatch-20261006`; base:
`15cd78760dee2a683781ce233924aa7a632319e2`.
Local source and disposable acceptance only. No provider request, real audience,
credentials, hosted migration, cloud write, activation, push or PR.

## Integrated behavior

This increment reuses 005 claims, the existing campaign producer/template,
consent and unsubscribe bridges, and the existing outbox. `marketing-dispatch.ts`
now invokes reminder validation for `rewards-promotion-v1` through the real
outbox route and the sender's render/retry checks. Missing dispatch source
authority denies reminders. No positive grant is stored in a queue payload.

`planReturnReminder` has a dispatch phase which checks the original half-open
deadline without imposing another undo delay. The exact selection is pinned in
005's existing private claim by a 006 enqueue overload, atomically with existing
outbox enqueue. Dispatch looks up the real outbox ID/batch, requires `sending`,
exact member/contact/payload, one row in the batch and unexpired durable evidence,
then re-reads the current server source. Its original fingerprint binds source,
campaign/version/review, offer/business, account/UID/contact, explicit timing and
caps, draft and funding reference. Changed or missing facts deny. An extension of
the deadline cannot silently extend the old occurrence. The current source
projection must be independently authorized; matching DTOs/configured digests
or `approved` values alone establish no review, funding or consent.

After the awaited source read, SQL cancellation/state/suppression is checked
again. Existing current consent, signed unsubscribe and double suppression checks
remain in the path. After the final suppression wait, a synchronous finish check
rechecks expiry, snapshot freshness and configuration. No SQL transaction is held
during network/source reads. Cross-service revocation and provider invocation are
not one atomic transaction; this is not instantaneous distributed revocation
proof. Any accepted live binding needs that limitation reviewed explicitly.

006 adds a private selection column, two exact execute-only functions and a
reminder-specific outbox trigger. Existing shared function definitions/ACLs are
unchanged. Durable batch identity identifies reminders even if vars are stripped.
Old 005-only/unbound reminders fail closed; they are not automatically adopted.
The correlation var `returnReminderKey` contains no UID/source/consent/funding
authority. Direct sender compatibility resolves that marker against exact stored
payload; missing/forged markers deny. Actual row-ID forwarding remains requested
below, and unbound direct promotional sends are refused by this workflow.

Any reminder `sending → queued` update, from stale recovery OR generic provider
backoff, becomes `failed/reminder_reconciliation_required`. Terminal reminder
rows cannot transition back to queued/sending. This covers a claim committed
before a process crash, discarded committed response, provider uncertainty and
failed refusal settlement. Claiming before any provider call still requires
reconciliation if its outcome is lost: absence of a send-log row proves nothing.
Sent/cancelled/failed rows and occurrence keys remain retained; no cap reservation
is released by this increment, no claim is stolen, and no replacement row/key is
minted. Essential/legacy recovery remains the existing behavior.

## Parent bindings and precise shared changes

1. Bind `createReturnReminderDispatchCheck({readCurrent, ...})` into
   `createMarketingDispatchCheck({reminder, ...})` using the same existing exact
   authorized current source projection as admission. The default has no source
   implementation and denies bound reminders. Build/accept the existing saved
   offer or approved business-return projection; no email lookup, browser/member
   session, fabricated visit, cold contact scan or balance-read account creation.
2. Parent owns the shared sender/route. Add `outboxId?: string` to `SendContext`
   in `resend.ts`, include it in `sendByTemplateKey`'s options Pick, pass
   `outboxId: row.id` from outbox-dispatch, and use
   `id: context.outboxId ?? "direct-send"` in its inner marketing check. The
   existing route already protects dispatch now; this strengthens inner identity
   and preserves ordinary non-reminder campaign rows through the same lookup.
3. For a bound reminder (`returnReminderKey` validated through this dispatch
   check), make ANY provider error/throw terminal
   `{outcome:"refused",code:"reminder_reconciliation_required"}` without the
   sender's automatic second provider call. The shared sender currently retains
   its same-execution retry with the existing stable row idempotency key. This
   stream revalidates source/expiry before that retry and 006 prevents all outer
   requeues, but does not claim the inherited inner retry is proven safe after
   provider uncertainty. Provider acceptance/packet loss/idempotency windows were
   not tested. Parent owns this final shared sending policy change.
4. With the unchanged shared claim function, `recovered_count` counts rows
   touched, including quarantined reminders; it is not a count of reminders
   safely requeued. Generic route backoff may likewise report `requeued:1` when
   the 006 trigger actually settles failed. Handle the terminal reminder outcome
   in item 3 and revise recovery wording/counters before live use. No shared
   `MessagingRepository`/CloudSql/outbox contract change is required for durable
   safety; accurate quarantine counters can be a parent-owned extension.

`createReturnReminderScheduledRun` composes the existing admission worker, with
an exact POST URL, Google signature/audience/issuer/verified service-account
identity and token expiry, rechecked across awaits. No `CRON_SECRET` fallback;
no request body/query may choose an audience. `selectDue()` is an injected server
callback with no request arguments. `batchLimit` must be explicit (1–25 is a
technical invocation bound, not commercial frequency). Dedicated proposed
configuration names are `REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE` and
`REWARDS_RETURN_REMINDERS_SCHEDULER_SERVICE_ACCOUNT`. Neither these settings nor
a verified caller supplies missing campaign/source/funding review. No scheduler
route/job/cadence is mounted or created by this bounded stream; parent owns that
composition and source. Caller signature tests use a synthetic verifier.

## Validation receipt

Node22 `v22.23.2`; existing read-only dependency cache via temporary ignored
`node_modules` link. No installs/manifests/locks or cache edits. Vitest used
`--configLoader runner --no-cache`.

- **215 passed in 11 files**: 44 new synthetic checks plus 171 prior focused
  admission/campaign/marketing/terminal/unsubscribe regressions. Three new tests
  exercise the real existing route → real sender → integrated reminder check,
  with provider/authority/storage mocked: pre-dispatch source cancellation,
  cancellation during actual promotional rendering, and retry-time withdrawal.
  No provider send or actual Google caller/source proof is claimed.
- **38 actual PostgreSQL 17.11 checks passed**, zero failed/skipped: unchanged
  29-check 001–005 acceptance plus nine new 006 checks. Real restricted SQL roles,
  transactions/rollbacks, private execution/no direct reads, forced RLS,
  migration rollback/wrong actor/duplicate refusal, exact payload and ambiguous
  batch denial, current SQL suppression/expiry, legacy unbound denial, real
  SKIP LOCKED contenders while a claim transaction holds its row, discarded
  committed claim response, failed terminal-settlement rollback, no automatic
  recovery/backoff replay, cancelled/sent immutability and essential coexistence.
  IAM-named roles are local synthetic fixtures, not real IAM authentication.
  Response discard is deliberate local fault modeling, not packet-loss injection.
- Whole-web strict TypeScript, scoped ESLint and staged whitespace checks passed
  (exit 0, no diagnostics). No full build/browser check needed for these
  server/SQL-only owned changes. Required `graphify update .` completed using AST
  extraction only; its ignored derived graph reports two partial extractions in
  existing admin review TSX files. Those files are untouched; TypeScript passed.

The new PG launcher reuses the accepted cache-only Docker/cleanup launcher and
the unchanged original bootstrap suite rather than duplicating them. Cached
image: `sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24`.
Fresh labeled container/network, tmpfs storage, random loopback port, no pull or
inherited credentials; exact container/network/config cleanup succeeded. Initial
sandbox Docker access failed before creating resources; authorized local-only
escalation then passed. This is not hosted Cloud SQL acceptance.

Commands (run from the assigned worktree):

```sh
/opt/homebrew/opt/node@22/bin/node node_modules/vitest/vitest.mjs run --config vitest.rewards.config.ts --configLoader runner --no-cache tests/rewards-boundary/rx-reminder-dispatch.test.ts tests/rewards-boundary/rx-reminder-dispatch-default-off.test.ts tests/rewards-boundary/rewards-return-reminders.test.ts tests/rewards-boundary/rewards-return-reminders-default-off.test.ts tests/rewards-boundary/rewards-campaign-producer.test.ts tests/rewards-boundary/rewards-marketing-dispatch.test.ts tests/rewards-boundary/rewards-marketing-terminal-retry.test.ts tests/rewards-boundary/rewards-marketing-outbox.test.ts tests/rewards-boundary/rewards-marketing-direct-sender.test.ts tests/rewards-boundary/rewards-marketing-unsubscribe.test.ts tests/rewards-boundary/rewards-marketing-unsubscribe-route.test.ts
/opt/homebrew/opt/node@22/bin/node tests/rewards-boundary/rx-reminder-dispatch-postgres-local.ts
/opt/homebrew/opt/node@22/bin/node node_modules/typescript/bin/tsc --noEmit --incremental false
/opt/homebrew/opt/node@22/bin/node node_modules/eslint/bin/eslint.js src/lib/messaging/marketing-dispatch.ts src/lib/messaging/rewards-return-reminders*.ts tests/rewards-boundary/rx-reminder*.ts
git diff --check
```

## Exact remaining operational gates

- Parent current authoritative source/approved audience binding, shared changes
  above, actual scheduled identity/service authorization, independent hosted
  Google/Cloud SQL/source/consent acceptance and approved scheduler mounting.
- Separately authorized exact-target migration/grant acceptance of 005/006 and
  shared coexistence, restore/rollback and quiescence of earlier executors.
- Reviewed commercial campaign/source, offer eligibility, funding where relevant,
  explicit windows/offsets/expiry/frequency/caps, current documents/template/sender/
  supplier policy. No approval/default values selected here. Actual checked-in
  `REWARDS_POLICIES_REQUIRE_REVIEW` remains true; delivery/producer/reminder gates
  remain independently off by default. No live activation authority is inferred.
- Reconciliation procedure for uncertain sending/refusal, provider acceptance
  and idempotency window, current-source revocation limits and honest dispatch
  counters. Never restore a failed row or mint a new key as a recovery shortcut.
- Approved retention/erasure for receipts, suppression, claims and the new private
  selection's exact UID; holds and accountable reconciliation. Hashes/UUIDs are
  pseudonymous. Token TTL is not retention. No automatic purge/cap release or
  erasure policy was invented. A unified cap across other marketing producers,
  if required, remains a separate integration gate.

PostgreSQL privilege/RLS/short-transaction/index references informed the existing
claim reuse, exact private execution and indexed batch guard. Runtime composition,
config, shared grants/contracts/outbox/sender/route, package files and the central
handoff are untouched. Wallet, Careers, Property/Move-in, Events/payment, banking,
real partner data and all financial authority remain outside this patch.
