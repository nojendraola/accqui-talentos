# Six-stream web integration — 6 October 2026

Local integration branch: `codex/six-web-integration-20261006`.
Accepted web base: `12165290c4fc9d3fabf510ad8953157a7b12c9b9`.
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
`accqui-mobile` repository. Its base includes the independent Wallet PR #54
candidate, not an assertion that that candidate has merged to backend main.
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
2. Review and resolve the existing backend Wallet-base dependency separately.
   Wallet replay migration 041 remains reserved; it is not in this acceptance.
3. Implement only the remaining real server bindings and release gates listed
   here and in the API handoff, using existing authoritative paths.
4. Review exact migration/checksum/grant plans and run isolated hosted acceptance
   before proposing controlled activation. Keep default-off during review.
5. Ask separately for external publication/production changes; this handoff does
   not authorize them or broaden any previously scoped approval.
