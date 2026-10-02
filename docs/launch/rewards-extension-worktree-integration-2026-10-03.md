# Rewards extension integration — 3 October 2026

## Authority and scope

Local implementation requested by Ola: finish remaining Rewards functionality,
including radius discovery, Super Admin Club activity, promotional campaigns,
native wallet passes and referral awards, using disjoint agent worktrees and
integrating existing code instead of rebuilding it. Six agents were used. This
is not permission to deploy cloud resources, send real email, issue real passes,
fund or credit points, push branches, open PRs or merge into shared main.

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
| Native wallets | Existing ledger/member card; read-only card preview, real offline Apple CMS/ZIP and Google signed Save-JWT adapters; injected issuer boundaries | Real Apple pass certificate/approved artwork, Google issuer/class and service-account signing, HTTPS routes/Apple push transport, account-deletion/revocation retention decision and actual device installation/update tests. Preview is not a wallet pass |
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
- Privacy guard unit/schema checks: 68 passed. Referral executor initial
  unit checks: 8 passed. Final combined API proof is tracked in the paired
  backend integration record; earlier suite results must not be called proof
  of later untested commits.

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

Finish combined API schema/contract/HTTP QA and commit the precise evidence;
review the two integration branches; resolve policy and wallet retention plus
referral commercial questions; approve exact isolated staging resources and
additive migrations; run real identity/member/business/consent/device tests;
retire fixtures and confirm rollback; only then prepare an explicit production
rollout with immutable images and independent gates. Do not reuse historic
production approvals for new migrations 031–036 or new authority.
