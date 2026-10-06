# Six-stream web integration — 6 October 2026

Local integration branch: `codex/six-web-integration-20261006`.
Original accepted web base: `12165290c4fc9d3fabf510ad8953157a7b12c9b9`.
Superseding accepted-main merge: `0fc2724` incorporates web main
`e953744471912e82d752a4b973fe0470f152eb24` (Wallet PR #161) without activation.
This is a source/readiness handoff, not rollout approval or a live-feature claim.

## Reuse and ownership

The six workers each audited existing code and had exclusive write sets. Parent
integration reused the current Rewards identity, business access, analytics,
Club summaries, campaign producer, consent, suppression and GCP outbox. No
existing sender, authentication system, points ledger or Wallet stream was rebuilt.
Careers, Property AI, Move-In, Events, banking and visits authority are unchanged.

Partner reports are integrated in `a15786d`; existing portal navigation is
connected in `cd90821`. Reminder admission is integrated in `216b7e4`.
The companion API branch is `codex/six-api-integration-20261006` in the separate
`accqui-mobile` repository. Its original base included Wallet PR #54's candidate.
Accepted backend main now includes Wallet PRs #54/#55 and is merged locally in
`60459cf`; the older source-dependency warning below is historical.
Each domain's detailed handoff records its actual interface and proof boundary.

## Connected report surface

`/partners/portal/reports/performance` and its POST-only `/download` route use
current business authorization on every request. The existing portal shows
Reports only when **both** `REWARDS_PARTNER_REPORTS_ENABLED` and
`REWARDS_RENTER_CLUB_ENABLED` are exactly `true`. Defaults remain off.
Reports reuse the modern shell and official Accqui logo, with 7/30/90-day
discovery filters, separately labelled Club source periods, bounded CSV and
printing. No customer identities or rent files are exported. Spending bands are
optional customer declarations, not verified sales, revenue or savings.

## Reminder admission — not a live scheduler

`createRewardsReturnReminders` and `CloudSqlReturnReminderRepository` are local,
unmounted server seams. Migration `infra/gcp/sql/messaging/005_return_reminder_claims.sql`
is unapplied to hosted infrastructure. Its exact token-bound claim/settlement
reuses the existing outbox. Current review and all admission gates remain off.
No reminder route, audience scan, schedule, provider request or email send was
created. Definite refusal cleanup can release only its own known-unused claim
after policy withdrawal; uncertain enqueue never releases a reservation.

Before activation, supply and verify the trusted scheduled caller, current GCP
audience/source projection, reviewed campaign window/frequency/caps, consent,
funding where applicable and schema grants. Actual dispatch must recheck expiry,
eligible offer, source/campaign cancellation and account closure. Existing
consent checks do not make those additional checks unnecessary. Retention,
erasure, uncertain-outcome reconciliation and hosted acceptance remain explicit
gates; no assumed approval or fabricated provider is supplied here.

## Local acceptance

- Parent combined non-browser run: **261 passed**. Its browser hook timed out
  under concurrent compilation; no browser pass is claimed from that run.
- Separate isolated Chromium run on the same source: **10 passed**, with all
  external requests blocked, synthetic data, 320/390/768/1440px layouts,
  keyboard controls, reduced motion and print checks.
- Reminder worker: **29 actual disposable PostgreSQL checks passed**, separately
  from its synthetic tests. Not hosted Cloud SQL, real identity or mail proof.
- Whole-web TypeScript passed, scoped lint passed on all new report/reminder
  files and the connected navigation, and the banned-lexicon/whitespace checks
  passed. Tested source is `216b7e467b795cd5d24531a3dd689ce642c92935`;
  handoff-only `2221411` changes no runtime source.
- Local production-format Next **webpack build passed, exit 0**, including
  built-in TypeScript, all 82 static pages and final trace generation. Both new
  report routes appear in the build manifest. A restricted-network attempt could
  not access existing Google Fonts and was stopped; the successful retry used
  cleared credentials, inert CI placeholders and default-off features. Webpack
  was used for the read-only cache-link layout; no shared build configuration was
  changed. This is not the deployment pipeline's immutable image or hosted
  identity/rollout acceptance. No mock font response or check-skipping was used.

The companion parent API source/check SHA
`e19977402b718a82773c8fe68a038330df0665f1` passed 191 focused checks, whole
backend/core strict TypeScript, scoped lint, local Node22 bundles and 4 actual
PG17 schema coexistence checks. Its later receipt-only commit is `c570fbc`.
These are separate local proofs, not real provider, funding or live flow proof.

Only local source integration and synthetic/disposable testing are authorized
by this workstream task. No push, PR, main merge, hosted migration, provider setup,
cloud deployment, traffic/DNS change, real-user activation, award or send occurred.
Do not enable these features from the local test results alone.

## Continue without repeating work

1. Use the exact two integration branches and domain handoffs; do not reconstruct
   modules from older chats or copy unrelated worktree contents.
2. Wallet accepted-main ancestry and genuine migration 041 are now resolved in
   source. Hosted registry/grants, trusted bootstrap, issuer/device and recovery
   acceptance remain separate. Reserved evidence barrier 045 remains missing.
3. Implement only the remaining real server bindings and release gates listed
   here and in the API handoff, using existing authoritative paths.
4. Review exact migration/checksum/grant plans and run isolated hosted acceptance
   before proposing controlled activation. Keep default-off during review.
5. Ask separately for external publication/production changes; this handoff does
   not authorize them or broaden any previously scoped approval.

## Runtime increment — connected dispatch, not live sending

Current tested web source: `d39956a409ef648ec0710ffd8589c33df4516dbd`.
API source: `3e42a0c03f6daefb4d38a36a56f52741f5583036`. The earlier foundation
receipt/build above remains historical; it is not a new production-image proof.

Reminder worker `bb8f40d` integrated as `03ee273`: dispatch now identifies the
exact protected outbox batch, revalidates current source/campaign/offer/account/
contact/expiry and checks durable cancellation again after the source await.
Current consent, signed unsubscribe and suppression checks remain authoritative.
An unbound direct promotional send cannot stand in for an approved scheduled row.
The new scheduled-run seam verifies Google caller/audience and accepts only a
bounded server-owned audience; it is deliberately unmounted until real sources
and approved operational policy exist. Defaults and review remain off/required.

Parent `d39956a` completes the shared sender/route changes:

- `outboxId` is carried through render-time and pre-provider rechecks. It is an
  exact stored-row identifier, never an authorization grant.
- A reminder provider error/throw or missing provider receipt requires terminal
  `reminder_reconciliation_required`, without an automatic second call. The
  route also treats reminder failures as terminal instead of generic backoff.
- Non-reminder campaigns and essential messages preserve their existing retry
  behavior. Actual synthetic tests verify that ordinary campaign dispatch still
  works with the newly forwarded row ID.
- Recovery logging describes touched stale rows, not proven safe requeues.
  SQL006 independently prevents reminder stale-claim/backoff resurrection even
  if process bookkeeping is lost. No reservation is stolen/released and no new
  occurrence key is created as an uncertainty-recovery shortcut.

Worker handoff `rx-reminder-dispatch-2026-10-06.md` documents the original parent
asks. Items 2/3 (row-ID forwarding and terminal provider handling), plus the
recovery wording in item 4, are now implemented; source/audience/scheduler,
commercial/consent/retention decisions and hosted migration/acceptance remain.
Cross-service revocation and the provider call are not an atomic transaction;
no instantaneous revocation guarantee is invented.

### Current checks and scope

- **220 distinct focused web boundary tests passed** across the 11 reminder,
  campaign, marketing, sender/outbox, consent and unsubscribe files. This
  includes five new parent checks: three uncertain provider outcomes, exact
  inner outbox-ID forwarding and unchanged non-reminder campaign retry.
- Frozen composed driver: **12 web + 7 backend synthetic checks passed** with
  stable source hashes and clean checkouts; scoped TypeScript passed. Result:
  `synthetic_pass_release_blocked`. No database/provider/browser claim follows
  from that receipt. An earlier run intentionally refused a changing snapshot.
- Whole-web strict TypeScript, scoped lint and banned-lexicon/diff checks passed
  on this final source and driver; the already accepted full webpack build
  and report Chromium suite were not redundantly repeated for server-only edits.
- Messaging worker independently passed **38 actual disposable PG17 checks**
  for 001–006. This is not hosted Cloud SQL, IAM authentication, actual consent
  or delivered-mail proof. Schema/restore, source authority, scheduler identity,
  approved templates/suppliers and uncertainty reconciliation remain live gates.

The companion API now includes private evidence HTTP/GCS transport, referral
readiness diagnostics, reciprocal original prepaid receipt exclusion and
protected loyalty offers. Its exact remaining implementation and source/migration
dependencies are listed in its updated integration handoff. The unchanged
modern portal/official logo and existing performance reports are reused; no
alternative design or duplicate dashboard was introduced.

No new provider configuration, real audience/send, cloud write, hosted migration,
push, PR, main merge, traffic/DNS switch or production activation occurred.

The parent strengthens the driver's byte inventory with actual sender/outbox,
legacy redemption, catalogue, prepaid award guard and report-route sources plus
the frozen 046/047 migration digests. Composed backend QA separately passed 12
actual local PG17 checks; see its exact source/grant/cleanup handoff. It is not
hosted acceptance, and the driver continues to report release blocked.

## Accepted-main reconciliation — 6 October 2026

Local merge `0fc2724` preserves the six-workstream changes and incorporates
accepted Wallet UI main `e953744471912e82d752a4b973fe0470f152eb24`. Companion
API merge `60459cf` incorporates accepted backend main
`b07a833a81e1e2cae1cbd20b04909fd14d093755`, including genuine migration 041.
The source inventory now verifies both accepted-main ancestors, pins 041 and
reports only the unresolved 045 sequence gap. Hosted application is unverified.

Only affected Wallet regressions were rerun: **77 checks passed** in four files,
including isolated Chromium, keyboard/expiry/navigation and duplicate-click
refusal. Every external browser request was blocked; no pass was issued and no
provider or real-user connection was made. The prior 220-check reminder/server
receipt and earlier production-format build remain historical, not new image
or live-delivery proof. Companion changed API runtime checks passed **24**.

The accepted main's dependency patch is retained unchanged, including its
existing Property AI worker lockfile patch; no Property AI authority changes
were introduced by this merge. No dependencies were downloaded/installed.
Nothing was pushed, deployed, funded, mailed, migrated on hosted infrastructure
or activated by this task. Keep the genuine release gates above intact.

Final source-hash-frozen driver passed **19 checks** plus scoped TypeScript on
clean web `10e7d35f4e1ca49e107cd5741a53b69eb137bc42` and API
`b38459232699838640f48ad2d636ba96ed0e1244`, with identical before/after
inventories. Result remains `synthetic_pass_release_blocked`. Whole-web and
backend TypeScript, scoped merge/inventory lint, banned-lexicon and whitespace
checks passed. The companion updated actual PG17.11 receipt covers 46 migrations
in 12 checks with no extra fixtures. Both temporary dependency-cache links were
removed; committed worktrees are retained. Later receipt-only commits change
no tested runtime source or release authority.
